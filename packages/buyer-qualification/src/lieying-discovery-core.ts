import { createHash } from 'node:crypto'

import type {
  CanonicalCandidateCompany,
  DiscoveryRunDefinition,
  RawDiscoveryEvidence,
} from '@aivoya/contracts'

import { createDiscoveryRunDefinition } from './canonical-candidate-company.js'
import {
  finalizeImportYetiCandidateCompanies,
  prepareImportYetiCandidateCompanies,
} from './importyeti-canonical-candidate-adapter.js'
import {
  finalizeOutscraperCanonicalCandidates,
  prepareOutscraperCanonicalCandidates,
} from './outscraper-canonical-candidate-adapter.js'

/**
 * Discovery for the buyer-hunting Agent.
 *
 * The Skill's contract asks for *deduplicable* candidate companies, and the distinction carries the
 * design. Merging two provider records into one company would mean emitting an entity whose
 * fingerprint describes something no provider actually returned; the caller could never trace a
 * field back to a response. So every record survives as its own candidate and each one carries a
 * key that says which other candidates are the same business. Whoever resolves identities later
 * decides what to merge, with the evidence still attached.
 *
 * Two things this deliberately does not do. It does not decide whether a candidate is worth
 * pursuing — only the coarse exclusions a search could have expressed itself. And it does not take
 * the search plan as a whole, only the query families and exclusions it needs, so a change to the
 * planning Skill's output shape cannot reach in here.
 */

export interface LieyingQueryFamily {
  familyId: string
  providerId: string
  terms: string[]
  geographyCodes: string[]
}

export interface LieyingDiscoveryProviderResponse {
  familyId: string
  providerId: string
  payload: unknown
  retrievedAt: string
  sourceConfidence: number
  sourceUri?: string
  license?: string
}

export interface LieyingDiscoveryExclusions {
  /** Matched against the candidate's country, case-insensitively. */
  excludedGeographyCodes: string[]
  /** Substrings that mark a company as a middleman rather than an end buyer. */
  intermediaryNamePatterns: string[]
}

export interface LieyingDiscoveryBudget {
  maxProviderCalls: number
  maxCandidates: number
}

export interface LieyingDiscoveryBinding {
  productQualificationProfileVersion: string
  productQualificationProfileFingerprint: string
  searchStrategyVersion: string
  searchStrategyFingerprint: string
}

export interface LieyingDiscoverBuyersInput {
  tenantId: string
  discoveredAt: string
  startedAt: string
  binding: LieyingDiscoveryBinding
  budget: LieyingDiscoveryBudget
  queryFamilies: LieyingQueryFamily[]
  exclusions: LieyingDiscoveryExclusions
  responses: LieyingDiscoveryProviderResponse[]
}

export type LieyingDiscoveryStopReason =
  | 'NO_QUERY_FAMILY'
  | 'RESPONSE_OWNERSHIP_UNVERIFIABLE'
  | 'PROVIDER_BUDGET_EXHAUSTED'
  | 'UNSUPPORTED_PROVIDER'
  | 'NO_PROVIDER_ROWS'

export interface LieyingDiscoveryStopped {
  status: 'STOPPED'
  reasonCode: LieyingDiscoveryStopReason
  detail: string
}

export type LieyingExclusionReason = 'EXCLUDED_GEOGRAPHY' | 'LIKELY_INTERMEDIARY'

/** Which observation the dedup key rests on. Weaker basis, weaker claim of sameness. */
export type LieyingDedupBasis = 'website-domain' | 'name-and-country' | 'provider-record'

export interface LieyingDiscoveredCandidate {
  candidate: CanonicalCandidateCompany
  dedupKey: string
  dedupBasis: LieyingDedupBasis
  /** Every basis this candidate can be matched on; sharing any one of them means one business. */
  matchKeys: string[]
  familyId: string
  providerId: string
}

export interface LieyingExcludedCandidate {
  candidate: CanonicalCandidateCompany
  dedupKey: string
  reasonCode: LieyingExclusionReason
  detail: string
}

export interface LieyingDuplicateGroup {
  dedupKey: string
  candidateIds: string[]
}

export interface LieyingProviderUsage {
  providerId: string
  familyId: string
  calls: number
  rowsReturned: number
  candidatesDerived: number
}

export interface LieyingProviderWarning {
  providerId: string
  code: string
  providerRecordId: string
  missingFields: string[]
}

export type LieyingDiscoveryReviewReason = 'ALL_CANDIDATES_EXCLUDED' | 'CANDIDATE_CAP_REACHED'

export interface LieyingDiscoveryProduced {
  status: 'COMPLETED' | 'REVIEW_REQUIRED'
  run: DiscoveryRunDefinition
  evidence: RawDiscoveryEvidence[]
  discovered: LieyingDiscoveredCandidate[]
  excluded: LieyingExcludedCandidate[]
  duplicateGroups: LieyingDuplicateGroup[]
  providerUsage: LieyingProviderUsage[]
  warnings: LieyingProviderWarning[]
  reasons: LieyingDiscoveryReviewReason[]
}

export type LieyingDiscoveryDecision = LieyingDiscoveryStopped | LieyingDiscoveryProduced

interface PreparedLane {
  response: LieyingDiscoveryProviderResponse
  family: LieyingQueryFamily
  rawEvidence: RawDiscoveryEvidence[]
  /** Finalisation needs the run, which is only known once every lane has been prepared. */
  candidates: (run: DiscoveryRunDefinition) => CanonicalCandidateCompany[]
  warnings: LieyingProviderWarning[]
}

export function discoverBuyerCandidates(input: LieyingDiscoverBuyersInput): LieyingDiscoveryDecision {
  const tenantId = input.tenantId.trim()
  if (!tenantId) throw new TypeError('tenantId is required')

  if (input.queryFamilies.length === 0) {
    return stop('NO_QUERY_FAMILY', 'No query family was planned, so there is nothing to search for.')
  }

  const familyById = new Map(input.queryFamilies.map((family) => [family.familyId, family]))

  // Ownership before anything else. A response whose family was never requested cannot be shown to
  // belong to this run, and a record we cannot attribute is worse than no record.
  for (const response of input.responses) {
    const family = familyById.get(response.familyId)
    if (!family) {
      return stop(
        'RESPONSE_OWNERSHIP_UNVERIFIABLE',
        `A response claims query family "${response.familyId}", which this run never requested.`,
      )
    }
    if (family.providerId !== response.providerId) {
      return stop(
        'RESPONSE_OWNERSHIP_UNVERIFIABLE',
        `Query family "${family.familyId}" was sent to ${family.providerId}, but a response arrived from ${response.providerId}.`,
      )
    }
  }

  if (input.responses.length > input.budget.maxProviderCalls) {
    return stop(
      'PROVIDER_BUDGET_EXHAUSTED',
      `This run allows ${input.budget.maxProviderCalls} provider call(s) but ${input.responses.length} response(s) arrived.`,
    )
  }

  const ordered = [...input.responses].sort(
    (left, right) =>
      compareCodeUnits(left.providerId, right.providerId) || compareCodeUnits(left.familyId, right.familyId),
  )

  const lanes: PreparedLane[] = []
  for (const response of ordered) {
    const family = familyById.get(response.familyId)!
    const lane = prepareLane({ tenantId, discoveredAt: input.discoveredAt, response, family })
    if (!lane) {
      return stop(
        'UNSUPPORTED_PROVIDER',
        `Query family "${family.familyId}" names provider ${response.providerId}, which this Skill cannot normalise.`,
      )
    }
    lanes.push(lane)
  }

  const evidence = lanes.flatMap((lane) => lane.rawEvidence)
  const providerRequests = lanes
    .filter((lane) => lane.rawEvidence.length > 0)
    .map((lane) => ({
      tenantId,
      providerId: lane.response.providerId,
      providerRequestId: lane.family.familyId,
      requestFingerprint: sha256(
        canonicalJson({
          familyId: lane.family.familyId,
          providerId: lane.family.providerId,
          terms: [...lane.family.terms].sort(compareCodeUnits),
          geographyCodes: [...lane.family.geographyCodes].sort(compareCodeUnits),
        }),
      ),
      requestedAt: lane.response.retrievedAt,
      rawEvidenceRefs: lane.rawEvidence.map((item) => ({ tenantId, rawEvidenceId: item.id })),
    }))

  if (providerRequests.length === 0) {
    // A discovery run is defined by the provider requests it is bound to; with no row from any
    // provider there is nothing to bind it to, so say that rather than emit an empty run.
    return stop('NO_PROVIDER_ROWS', 'No provider returned a single row, so this run cannot be bound to any request.')
  }

  const run = createDiscoveryRunDefinition({
    draft: {
      tenantId,
      productQualificationProfileVersion: input.binding.productQualificationProfileVersion,
      productQualificationProfileFingerprint: input.binding.productQualificationProfileFingerprint,
      searchStrategyVersion: input.binding.searchStrategyVersion,
      searchStrategyFingerprint: input.binding.searchStrategyFingerprint,
      startedAt: input.startedAt,
      providerRequests,
      warnings: [],
    },
    evidence,
  })

  const discovered: LieyingDiscoveredCandidate[] = []
  const excluded: LieyingExcludedCandidate[] = []
  const providerUsage: LieyingProviderUsage[] = []
  const warnings: LieyingProviderWarning[] = []

  for (const lane of lanes) {
    const candidates = lane.candidates(run)
    providerUsage.push({
      providerId: lane.response.providerId,
      familyId: lane.family.familyId,
      calls: 1,
      rowsReturned: lane.rawEvidence.length,
      candidatesDerived: candidates.length,
    })
    warnings.push(...lane.warnings)

    for (const candidate of candidates) {
      const key = dedupKeyFor(candidate)
      const exclusion = excludeReasonFor(candidate, input.exclusions)
      if (exclusion) {
        excluded.push({ candidate, dedupKey: key.value, ...exclusion })
        continue
      }
      discovered.push({
        candidate,
        dedupKey: key.value,
        dedupBasis: key.basis,
        matchKeys: key.matchKeys,
        familyId: lane.family.familyId,
        providerId: lane.response.providerId,
      })
    }
  }

  discovered.sort((left, right) => compareCodeUnits(left.candidate.id, right.candidate.id))
  excluded.sort((left, right) => compareCodeUnits(left.candidate.id, right.candidate.id))
  providerUsage.sort(
    (left, right) =>
      compareCodeUnits(left.providerId, right.providerId) || compareCodeUnits(left.familyId, right.familyId),
  )
  warnings.sort(
    (left, right) =>
      compareCodeUnits(left.providerId, right.providerId) ||
      compareCodeUnits(left.providerRecordId, right.providerRecordId) ||
      compareCodeUnits(left.code, right.code),
  )

  const reasons: LieyingDiscoveryReviewReason[] = []
  if (discovered.length === 0 && excluded.length > 0) reasons.push('ALL_CANDIDATES_EXCLUDED')
  // Nothing is dropped when the cap is passed — a silently truncated list reads as a complete one.
  if (discovered.length > input.budget.maxCandidates) reasons.push('CANDIDATE_CAP_REACHED')

  return {
    status: reasons.length > 0 ? 'REVIEW_REQUIRED' : 'COMPLETED',
    run,
    evidence,
    discovered,
    excluded,
    duplicateGroups: groupDuplicates(discovered),
    providerUsage,
    warnings,
    reasons,
  }
}

function prepareLane(input: {
  tenantId: string
  discoveredAt: string
  response: LieyingDiscoveryProviderResponse
  family: LieyingQueryFamily
}): PreparedLane | undefined {
  const { tenantId, discoveredAt, response, family } = input
  const preparationInput = {
    tenantId,
    payload: response.payload,
    retrievedAt: response.retrievedAt,
    discoveredAt,
    sourceConfidence: response.sourceConfidence,
    ...(response.sourceUri ? { sourceUri: response.sourceUri } : {}),
    ...(response.license ? { license: response.license } : {}),
  }

  if (response.providerId === 'importyeti') {
    const prepared = prepareImportYetiCandidateCompanies(preparationInput)
    return {
      response,
      family,
      rawEvidence: prepared.rawEvidence,
      candidates: (run) => finalizeImportYetiCandidateCompanies({ discoveryRun: run, prepared }),
      warnings: prepared.warnings.map((warning) => ({ providerId: 'importyeti', ...warning })),
    }
  }

  if (response.providerId === 'outscraper') {
    const prepared = prepareOutscraperCanonicalCandidates(preparationInput)
    return {
      response,
      family,
      rawEvidence: prepared.rawEvidence,
      candidates: (run) => finalizeOutscraperCanonicalCandidates({ discoveryRun: run, prepared }),
      warnings: prepared.warnings.map((warning) => ({ providerId: 'outscraper', ...warning })),
    }
  }

  return undefined
}

/**
 * A candidate carries every basis it can be matched on, not just its strongest one.
 *
 * Providers describe the same business differently: a directory knows its website, a customs
 * record knows only a name and a country. If each candidate were keyed on its own best basis, the
 * two would never meet — which is exactly the cross-provider duplicate that matters most. So each
 * candidate advertises all its bases and any shared one links them.
 */
function dedupKeyFor(candidate: CanonicalCandidateCompany): {
  value: string
  basis: LieyingDedupBasis
  matchKeys: string[]
} {
  const matchKeys: string[] = []

  const domain = normalizeDomain(factValue(candidate, ['domain', 'website']))
  if (domain) matchKeys.push(`domain:${domain}`)

  // The two adapters name the same thing differently — one returns a company name, the other a
  // name — so a key that reads only one of them misses every cross-provider duplicate.
  const name = normalizeName(factValue(candidate, ['companyName', 'name']))
  const country = normalizeName(factValue(candidate, ['country']))
  if (name && country) matchKeys.push(`name:${name}|country:${country}`)

  // Always present, and unique to one provider's record. It gives a candidate with no shared
  // observation an identity of its own instead of letting it fall in with someone else's company.
  const identity = candidate.providerIdentities[0]
  matchKeys.push(`provider:${identity?.providerId ?? 'unknown'}:${identity?.providerCompanyId ?? candidate.id}`)

  const basis: LieyingDedupBasis = domain
    ? 'website-domain'
    : name && country
      ? 'name-and-country'
      : 'provider-record'

  return { value: matchKeys[0]!, basis, matchKeys }
}

function excludeReasonFor(
  candidate: CanonicalCandidateCompany,
  exclusions: LieyingDiscoveryExclusions,
): { reasonCode: LieyingExclusionReason; detail: string } | undefined {
  const country = factValue(candidate, ['country'])
  if (country) {
    const match = exclusions.excludedGeographyCodes.find(
      (code) => normalizeName(code) === normalizeName(country),
    )
    if (match) {
      return { reasonCode: 'EXCLUDED_GEOGRAPHY', detail: `Located in ${country}, which this search excludes.` }
    }
  }

  const name = factValue(candidate, ['companyName', 'name'])
  if (name) {
    const lowered = name.toLowerCase()
    const match = exclusions.intermediaryNamePatterns.find((pattern) => lowered.includes(pattern.toLowerCase()))
    if (match) {
      return {
        reasonCode: 'LIKELY_INTERMEDIARY',
        detail: `Name contains "${match}", which marks a reseller or forwarder rather than an end buyer.`,
      }
    }
  }

  return undefined
}

/**
 * Sameness has to be transitive: if a customs record and a directory listing share a name, and that
 * directory listing shares a website with a third record, all three are one business. Grouping key
 * by key would report them as two overlapping pairs and leave the reader to work it out.
 */
function groupDuplicates(discovered: LieyingDiscoveredCandidate[]): LieyingDuplicateGroup[] {
  const parent = new Map<string, string>()
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root) ?? root
    return root
  }
  const union = (left: string, right: string): void => {
    const [a, b] = [find(left), find(right)]
    if (a !== b) parent.set(compareCodeUnits(a, b) <= 0 ? b : a, compareCodeUnits(a, b) <= 0 ? a : b)
  }

  for (const entry of discovered) parent.set(entry.candidate.id, entry.candidate.id)

  const firstHolderOfKey = new Map<string, string>()
  for (const entry of discovered) {
    for (const key of entry.matchKeys) {
      const held = firstHolderOfKey.get(key)
      if (held === undefined) firstHolderOfKey.set(key, entry.candidate.id)
      else union(held, entry.candidate.id)
    }
  }

  const membersByRoot = new Map<string, string[]>()
  for (const entry of discovered) {
    const root = find(entry.candidate.id)
    membersByRoot.set(root, [...(membersByRoot.get(root) ?? []), entry.candidate.id])
  }

  const keyOf = new Map(discovered.map((entry) => [entry.candidate.id, entry.dedupKey]))
  return [...membersByRoot.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([root, ids]) => ({
      dedupKey: keyOf.get(root) ?? root,
      candidateIds: [...ids].sort(compareCodeUnits),
    }))
    .sort((left, right) => compareCodeUnits(left.dedupKey, right.dedupKey))
}

function factValue(candidate: CanonicalCandidateCompany, keys: string[]): string | undefined {
  for (const key of keys) {
    const fact = candidate.facts.find((item) => item.key === key && typeof item.value === 'string')
    if (fact && typeof fact.value === 'string' && fact.value.trim()) return fact.value.trim()
  }
  return undefined
}

function normalizeName(value: string | undefined): string | undefined {
  if (!value) return undefined
  const normalized = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
  return normalized || undefined
}

function normalizeDomain(value: string | undefined): string | undefined {
  if (!value) return undefined
  const withoutScheme = value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  const host = withoutScheme.split('/')[0]?.split('?')[0]?.split('#')[0]
  const bare = host?.replace(/^www\./, '').replace(/\.$/, '')
  return bare && bare.includes('.') ? bare : undefined
}

function stop(reasonCode: LieyingDiscoveryStopReason, detail: string): LieyingDiscoveryStopped {
  return { status: 'STOPPED', reasonCode, detail }
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
