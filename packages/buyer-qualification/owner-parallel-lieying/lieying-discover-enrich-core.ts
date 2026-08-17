import {
  computeAgentCanonicalFingerprint,
  type AgentEvidenceRef,
  type AgentRunContext,
  type BuyerSearchStrategy,
  type LieyingBuyerSearchResponse,
  type LieyingCandidateCompanySetArtifact,
  type LieyingContactEnrichmentResponse,
  type LieyingEnrichedContactSetArtifact,
  type LieyingNormalizedContact,
} from '@aivoya/contracts'

export type LieyingDiscoverCoreStatus = 'completed' | 'needs_review' | 'stopped'
export type LieyingEnrichCoreStatus = 'completed' | 'needs_review' | 'stopped'

export interface LieyingDiscoverCoreInput {
  readonly context: Pick<AgentRunContext, 'tenantId' | 'productProfileVersion' | 'productProfileFingerprint' | 'asOf'>
  readonly strategy: BuyerSearchStrategy
  readonly responses: readonly LieyingBuyerSearchResponse[]
  readonly budget: {
    readonly maxProviderCalls: number
    readonly maxResults: number
    readonly maxCredits: number
  }
}

export interface LieyingDiscoverCoreResult {
  readonly status: LieyingDiscoverCoreStatus
  readonly evidenceIds: readonly string[]
  readonly warnings: readonly string[]
  readonly reasonCode?: string
  readonly artifact?: LieyingCandidateCompanySetArtifact
}

export type LieyingSuppressionState = 'CURRENT' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED'

export interface LieyingSuppressionFact {
  readonly state: LieyingSuppressionState
  readonly evidenceIds: readonly string[]
}

export interface LieyingEnrichCoreInput {
  readonly context: Pick<AgentRunContext, 'tenantId' | 'productProfileVersion' | 'productProfileFingerprint' | 'asOf'>
  readonly verifiedCompanyArtifact: {
    readonly artifactId: string
    readonly fingerprint: string
    readonly resolvedCompanyId: string
    readonly evidenceIds: readonly string[]
    readonly lineageEvidenceIds: readonly string[]
    readonly canonicalDomain?: string
    readonly providerIdentityKeys: readonly string[]
  }
  readonly response: LieyingContactEnrichmentResponse
  readonly evidenceRefs: readonly AgentEvidenceRef[]
  /** Explicit suppression fact from the trusted lineage. Missing means UNKNOWN, never clear. */
  readonly suppression?: LieyingSuppressionFact
}

export interface LieyingEnrichCoreResult {
  readonly status: LieyingEnrichCoreStatus
  readonly evidenceIds: readonly string[]
  readonly warnings: readonly string[]
  readonly reasonCode?: string
  readonly suppression: LieyingSuppressionFact
  readonly artifact?: LieyingEnrichedContactSetArtifact
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function isStale(capturedAt: string, expiresAt: string | undefined, asOf: string): boolean {
  const asOfMs = Date.parse(asOf)
  const capturedMs = Date.parse(capturedAt)
  const expiresMs = expiresAt ? Date.parse(expiresAt) : Number.POSITIVE_INFINITY
  return !Number.isFinite(asOfMs) || !Number.isFinite(capturedMs) || capturedMs > asOfMs || expiresMs < asOfMs
}

function factValue(candidate: LieyingBuyerSearchResponse['candidates'][number], key: string): string | undefined {
  const fact = candidate.facts.find((entry) => entry.key === key && (entry.state === 'OBSERVED' || entry.state === 'INFERRED'))
  return typeof fact?.value === 'string' ? fact.value : undefined
}

function providerKeys(candidate: LieyingBuyerSearchResponse['candidates'][number]): string[] {
  return candidate.providerIdentities.flatMap((identity) => [
    identity.providerCompanyId,
    identity.providerListingId,
    identity.providerTradeBuyerId,
  ].filter((value): value is string => Boolean(value)).map((value) => `${identity.providerId}:${value}`))
}

function candidateSummary(candidate: LieyingBuyerSearchResponse['candidates'][number]) {
  const domains = sortedUnique(candidate.facts
    .filter((fact) => fact.key.toLowerCase().includes('domain') && typeof fact.value === 'string')
    .map((fact) => String(fact.value).toLowerCase()))
  const keys = sortedUnique(providerKeys(candidate))
  const evidenceIds = sortedUnique(candidate.provenance.evidenceRefs.map(({ rawEvidenceId }) => rawEvidenceId))
  const facts = candidate.facts
    .filter((fact) => fact.state === 'OBSERVED' || fact.state === 'INFERRED')
    .map((fact) => ({
      key: fact.key,
      state: fact.state as 'OBSERVED' | 'INFERRED',
      value: fact.value ?? null,
      evidenceIds: sortedUnique(fact.evidenceRefs.map(({ rawEvidenceId }) => rawEvidenceId)),
    }))
    .sort((left, right) => compareUtf16(left.key, right.key))
  return {
    id: candidate.id,
    fingerprint: candidate.fingerprint,
    tenantId: candidate.tenantId,
    companyName: factValue(candidate, 'companyName') ?? candidate.id,
    domains,
    providerIdentityKeys: keys,
    sourceCandidateIds: [candidate.id].sort(compareUtf16),
    facts,
    evidenceIds,
  }
}

function explicitKeys(candidate: LieyingBuyerSearchResponse['candidates'][number]): Array<{ type: 'CANONICAL_COMPANY_ID' | 'DOMAIN' | 'PROVIDER_ENTITY_ID' | 'NORMALIZED_NAME_COUNTRY'; key: string }> {
  const keys: Array<{ type: 'CANONICAL_COMPANY_ID' | 'DOMAIN' | 'PROVIDER_ENTITY_ID' | 'NORMALIZED_NAME_COUNTRY'; key: string }> = []
  if (candidate.resolvedCompanyId) keys.push({ type: 'CANONICAL_COMPANY_ID', key: candidate.resolvedCompanyId })
  for (const domain of candidate.facts
    .filter((fact) => fact.key.toLowerCase().includes('domain') && typeof fact.value === 'string')
    .map((fact) => String(fact.value).toLowerCase())) {
    keys.push({ type: 'DOMAIN', key: domain })
  }
  for (const key of providerKeys(candidate)) keys.push({ type: 'PROVIDER_ENTITY_ID', key })
  const name = factValue(candidate, 'companyName')?.toLocaleLowerCase('en-US')
  const country = factValue(candidate, 'country')?.toLocaleLowerCase('en-US')
  if (name && country) keys.push({ type: 'NORMALIZED_NAME_COUNTRY', key: `${name}:${country}` })
  return keys
}

function responseEvidenceIds(responses: readonly LieyingBuyerSearchResponse[]): string[] {
  return sortedUnique(responses.flatMap((response) => response.evidenceRefs.map(({ id }) => id)))
}

function responseWarnings(responses: readonly LieyingBuyerSearchResponse[]): string[] {
  const warnings: string[] = []
  for (const response of responses) {
    if (response.status === 'PARTIAL') warnings.push(`partial-response:${response.responseId}`)
    if (response.license.state !== 'ALLOWED') warnings.push(`license-${response.license.state.toLowerCase()}:${response.responseId}`)
  }
  return sortedUnique(warnings)
}

function buildCandidateSetArtifact(
  input: LieyingDiscoverCoreInput,
  responses: readonly LieyingBuyerSearchResponse[],
  candidateSummaries: readonly ReturnType<typeof candidateSummary>[],
  deduplicationGroups: LieyingCandidateCompanySetArtifact['deduplicationGroups'],
  conflicts: LieyingCandidateCompanySetArtifact['conflicts'],
  evidenceIds: readonly string[],
  warnings: readonly string[],
): LieyingCandidateCompanySetArtifact {
  const discoveryRunId = responses[0]!.discoveryRunId
  const providerUsage = responses.map((response) => ({
    providerId: response.request.providerId,
    providerRequestId: response.request.providerRequestId,
    adapterId: response.adapter.adapterId,
    usage: response.usage,
  })).sort((left, right) => compareUtf16(`${left.providerId}:${left.providerRequestId}`, `${right.providerId}:${right.providerRequestId}`))
  const content = {
    productProfileVersion: input.context.productProfileVersion,
    productProfileFingerprint: input.context.productProfileFingerprint,
    searchStrategyVersion: input.strategy.version,
    searchStrategyFingerprint: input.strategy.fingerprint,
    discoveryRunId,
    candidates: [...candidateSummaries].sort((left, right) => compareUtf16(left.id, right.id)),
    deduplicationGroups: [...deduplicationGroups].sort((left, right) => compareUtf16(`${left.keyType}:${left.key}`, `${right.keyType}:${right.key}`)),
    conflicts: [...conflicts].sort((left, right) => compareUtf16(`${left.field}:${left.candidateIds.join(',')}`, `${right.field}:${right.candidateIds.join(',')}`)),
    providerUsage,
    evidenceIds: sortedUnique(evidenceIds),
    warnings: sortedUnique(warnings),
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...content,
    artifactId: `candidate-company-set:${fingerprint}`,
    artifactType: 'candidate_company_set',
    schemaVersion: 'candidate-company-set/v1',
    version: '1.0.0',
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: input.context.tenantId,
    entityId: discoveryRunId,
  }
}

export function discoverLieyingBuyers(input: LieyingDiscoverCoreInput): LieyingDiscoverCoreResult {
  const responses = [...input.responses].sort((left, right) => compareUtf16(left.responseId, right.responseId))
  const evidenceIds = sortedUnique([...responseEvidenceIds(responses), ...input.strategy.evidenceRefs])
  const warnings = responseWarnings(responses)
  if (responses.length === 0) return { status: 'stopped', evidenceIds: [], warnings: [], reasonCode: 'no_response' }
  const budgetCalls = responses.reduce((sum, response) => sum + response.usage.providerCalls, 0)
  const budgetCredits = responses.reduce((sum, response) => sum + response.usage.credits, 0)
  const resultCount = responses.reduce((sum, response) => sum + response.usage.resultCount, 0)
  if (budgetCalls > input.budget.maxProviderCalls || budgetCredits > input.budget.maxCredits || resultCount > input.budget.maxResults) {
    return { status: 'stopped', evidenceIds: [], warnings: ['provider-budget-exceeded'], reasonCode: 'provider_budget_exceeded' }
  }
  if (responses.some((response) => response.status === 'CHALLENGED' || response.status === 'RATE_LIMITED' || response.usage.state === 'CHALLENGED' || response.usage.state === 'RATE_LIMITED')) {
    return { status: 'stopped', evidenceIds: [], warnings: ['provider-challenge-or-rate-limit'], reasonCode: 'provider_challenge_or_rate_limit' }
  }

  const allStale = responses.every((response) => isStale(response.capturedAt, response.expiresAt, input.context.asOf)
    || response.evidenceRefs.every((ref) => isStale(ref.capturedAt, ref.expiresAt, input.context.asOf)))
  const candidates = responses.flatMap((response) => response.candidates.map((candidate) => ({ candidate, response })))
  if (allStale || candidates.length === 0) {
    return { status: 'stopped', evidenceIds: [], warnings: allStale ? ['all-responses-stale'] : ['no-usable-candidates'], reasonCode: allStale ? 'all_responses_stale' : 'no_usable_candidates' }
  }

  const grouped = new Map<string, { type: 'CANONICAL_COMPANY_ID' | 'DOMAIN' | 'PROVIDER_ENTITY_ID' | 'NORMALIZED_NAME_COUNTRY'; key: string; candidates: typeof candidates }>()
  for (const entry of candidates) {
    for (const explicit of explicitKeys(entry.candidate)) {
      const groupKey = `${explicit.type}:${explicit.key}`
      const group = grouped.get(groupKey) ?? { ...explicit, candidates: [] }
      group.candidates.push(entry)
      grouped.set(groupKey, group)
    }
  }
  const deduplicationGroups: LieyingCandidateCompanySetArtifact['deduplicationGroups'] = []
  const conflicts: LieyingCandidateCompanySetArtifact['conflicts'] = []
  let ambiguous = false
  for (const group of grouped.values()) {
    const ids = sortedUnique(group.candidates.map(({ candidate }) => candidate.id))
    if (ids.length < 2) continue
    const evidence = sortedUnique(group.candidates.flatMap(({ candidate }) => candidate.provenance.evidenceRefs.map(({ rawEvidenceId }) => rawEvidenceId)))
    const fingerprints = sortedUnique(group.candidates.map(({ candidate }) => candidate.fingerprint))
    const resolution = fingerprints.length === 1 ? 'MERGED' : 'AMBIGUOUS'
    if (resolution === 'AMBIGUOUS') {
      ambiguous = true
      conflicts.push({ candidateIds: ids, field: group.key, explanation: 'Explicit identity key has conflicting candidate fingerprints; candidates remain separate.', evidenceIds: evidence })
    }
    deduplicationGroups.push({ keyType: group.type, key: group.key, candidateIds: ids, resolution, evidenceIds: evidence })
  }
  const summaries = candidates.map(({ candidate }) => candidateSummary(candidate))
  const responseCurrent = responses.every((response) => !isStale(response.capturedAt, response.expiresAt, input.context.asOf))
  const review = ambiguous || !responseCurrent || responses.some((response) => response.status !== 'COMPLETED' || response.license.state !== 'ALLOWED')
  const artifact = buildCandidateSetArtifact(input, responses, summaries, deduplicationGroups, conflicts, evidenceIds, [...warnings, ...(review ? ['response-requires-review'] : [])])
  return {
    status: review ? 'needs_review' : 'completed',
    evidenceIds,
    warnings: artifact.warnings,
    ...(review ? { reasonCode: ambiguous ? 'ambiguous_candidate_identity' : 'partial_or_stale_response' } : {}),
    ...(review ? {} : { artifact }),
  }
}

function contactEvidenceCurrent(contact: LieyingNormalizedContact, evidenceById: ReadonlyMap<string, AgentEvidenceRef>, asOf: string): boolean {
  return contact.evidenceIds.some((id) => {
    const ref = evidenceById.get(id)
    return Boolean(ref && !isStale(ref.capturedAt, ref.expiresAt, asOf))
  })
}

function channelEvidenceCurrent(channel: { readonly evidenceIds: readonly string[] }, evidenceById: ReadonlyMap<string, AgentEvidenceRef>, asOf: string): boolean {
  return channel.evidenceIds.some((id) => {
    const ref = evidenceById.get(id)
    return Boolean(ref && !isStale(ref.capturedAt, ref.expiresAt, asOf))
  })
}

function contactReachability(contact: LieyingNormalizedContact) {
  return contact.channels.map((channel) => ({
    type: channel.type,
    state: channel.state,
    verified: channel.verified,
    ...(channel.addressFingerprint ? { addressFingerprint: channel.addressFingerprint } : {}),
    evidenceIds: sortedUnique(channel.evidenceIds),
  })).sort((left, right) => compareUtf16(left.type, right.type))
}

function buildContactSetArtifact(input: LieyingEnrichCoreInput, contacts: readonly LieyingNormalizedContact[], evidenceIds: readonly string[], warnings: readonly string[], conflicts: LieyingEnrichedContactSetArtifact['conflicts'], suppression: LieyingSuppressionFact): LieyingEnrichedContactSetArtifact {
  const normalizedContacts = contacts.map((contact) => ({
    contactId: contact.contactId,
    providerContactId: contact.providerContactId,
    displayName: contact.displayName,
    title: contact.title,
    role: contact.role,
    employerState: contact.employerState,
    reachability: contactReachability(contact),
    evidenceIds: sortedUnique(contact.evidenceIds),
    warnings: sortedUnique(contact.warnings),
  })).sort((left, right) => {
    const leftScore = left.role === 'purchasing' || left.role === 'sourcing' || left.role === 'supply_chain' ? 0 : left.role === 'category' || left.role === 'engineering' ? 1 : 2
    const rightScore = right.role === 'purchasing' || right.role === 'sourcing' || right.role === 'supply_chain' ? 0 : right.role === 'category' || right.role === 'engineering' ? 1 : 2
    return leftScore - rightScore || compareUtf16(left.contactId, right.contactId)
  })
  const content = {
    productProfileVersion: input.context.productProfileVersion,
    productProfileFingerprint: input.context.productProfileFingerprint,
    resolvedCompanyId: input.verifiedCompanyArtifact.resolvedCompanyId,
    verifiedCompanyArtifactId: input.verifiedCompanyArtifact.artifactId,
    verifiedCompanyFingerprint: input.verifiedCompanyArtifact.fingerprint,
    ...(input.verifiedCompanyArtifact.canonicalDomain ? { companyDomain: input.verifiedCompanyArtifact.canonicalDomain } : {}),
    providerIdentityKeys: sortedUnique(input.verifiedCompanyArtifact.providerIdentityKeys),
    suppression: { state: suppression.state, evidenceIds: sortedUnique(suppression.evidenceIds) },
    contacts: normalizedContacts,
    conflicts: [...conflicts].sort((left, right) => compareUtf16(`${left.field}:${left.contactIds.join(',')}`, `${right.field}:${right.contactIds.join(',')}`)),
    evidenceIds: sortedUnique(evidenceIds),
    warnings: sortedUnique(warnings),
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    ...content,
    artifactId: `enriched-contact-set:${fingerprint}`,
    artifactType: 'enriched_contact_set',
    schemaVersion: 'enriched-contact-set/v1',
    version: '1.0.0',
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: input.context.tenantId,
    entityId: input.verifiedCompanyArtifact.resolvedCompanyId,
  }
}

export function enrichLieyingBuyerContacts(input: LieyingEnrichCoreInput): LieyingEnrichCoreResult {
  const response = input.response
  const evidenceById = new Map(input.evidenceRefs.map((ref) => [ref.id, ref]))
  const suppression: LieyingSuppressionFact = {
    state: input.suppression?.state ?? 'UNKNOWN',
    evidenceIds: sortedUnique(input.suppression?.evidenceIds ?? []),
  }
  const terminal = (reasonCode: string, warnings: readonly string[]): LieyingEnrichCoreResult => ({
    status: 'stopped', evidenceIds: [], warnings, reasonCode, suppression,
  })
  if (suppression.state === 'CURRENT') return terminal('suppression_active', ['suppressed-company'])
  if (response.status === 'CHALLENGED' || response.status === 'RATE_LIMITED' || response.usage.state === 'CHALLENGED' || response.usage.state === 'RATE_LIMITED') {
    return terminal('provider_challenge_or_rate_limit', ['provider-challenge-or-rate-limit'])
  }
  if (isStale(response.capturedAt, response.expiresAt, input.context.asOf)) {
    return terminal('stale_response', ['contact-response-stale'])
  }
  const verifiedEvidence = input.verifiedCompanyArtifact.evidenceIds.map((id) => evidenceById.get(id))
  if (verifiedEvidence.length > 0 && verifiedEvidence.every((ref) => !ref || isStale(ref.capturedAt, ref.expiresAt, input.context.asOf))) {
    return terminal('verified_company_identity_stale', ['verified-company-identity-stale'])
  }
  const verifiedPartiallyStale = verifiedEvidence.some((ref) => !ref || isStale(ref.capturedAt, ref.expiresAt, input.context.asOf))
  if (response.contacts.length === 0) return terminal('no_usable_contacts', ['no-usable-contacts'])
  const currentContacts = response.contacts.filter((contact) => contact.employerState === 'CURRENT' && contactEvidenceCurrent(contact, evidenceById, input.context.asOf))
  if (currentContacts.length === 0) {
    const allStale = response.contacts.every((contact) => !contactEvidenceCurrent(contact, evidenceById, input.context.asOf))
    return terminal(allStale ? 'all_contact_evidence_stale' : 'company_employment_unresolved', [allStale ? 'all-contact-evidence-stale' : 'company-employment-unresolved'])
  }
  const evidenceIds = sortedUnique([
    ...response.evidenceRefs.map(({ id }) => id),
    ...suppression.evidenceIds,
    ...input.verifiedCompanyArtifact.evidenceIds,
    ...input.verifiedCompanyArtifact.lineageEvidenceIds,
  ])
  const conflicts: LieyingEnrichedContactSetArtifact['conflicts'] = []
  const byName = new Map<string, LieyingNormalizedContact[]>()
  for (const contact of response.contacts) {
    const key = contact.displayName.toLocaleLowerCase('en-US')
    const list = byName.get(key) ?? []
    list.push(contact)
    byName.set(key, list)
  }
  let reviewReason: string | undefined
  let hasReviewIssue = response.status !== 'COMPLETED' || response.license.state !== 'ALLOWED'
  for (const contacts of byName.values()) {
    const titles = sortedUnique(contacts.map((contact) => contact.title.toLocaleLowerCase('en-US')))
    if (titles.length > 1) {
      hasReviewIssue = true
      reviewReason = 'conflicting_contact_titles'
      conflicts.push({ contactIds: sortedUnique(contacts.map(({ contactId }) => contactId)), field: 'title', explanation: 'The same normalized contact has conflicting titles; no title was silently selected.', evidenceIds: sortedUnique(contacts.flatMap(({ evidenceIds: ids }) => ids)) })
    }
  }
  const staleNonCritical = response.contacts.some((contact) => contact.employerState === 'STALE' || contact.channels.some((channel) => channel.state === 'STALE'))
  if (staleNonCritical) hasReviewIssue = true
  // A completed enrichment requires at least one bounded (CURRENT, evidence-backed)
  // reachability state; zero-channel or UNKNOWN-only contact sets cannot hand off.
  const hasBoundedReachability = currentContacts.some((contact) =>
    contact.channels.some((channel) => channel.state === 'CURRENT' && channelEvidenceCurrent(channel, evidenceById, input.context.asOf)))
  if (!hasBoundedReachability) {
    hasReviewIssue = true
    reviewReason = reviewReason ?? 'no_bounded_reachability'
  }
  if (verifiedPartiallyStale) {
    hasReviewIssue = true
    reviewReason = reviewReason ?? 'verified_identity_partially_stale'
  }
  if (suppression.state === 'STALE' || suppression.state === 'CONTRADICTED') {
    hasReviewIssue = true
    reviewReason = reviewReason ?? 'suppression_not_clear'
  }
  const artifact = buildContactSetArtifact(input, currentContacts, evidenceIds, [
    ...(hasReviewIssue ? ['contact-response-requires-review'] : []),
    ...(suppression.state === 'UNKNOWN' ? ['suppression-not-clear'] : []),
    ...response.contacts.flatMap((contact) => contact.warnings),
  ], conflicts, suppression)
  return {
    status: hasReviewIssue ? 'needs_review' : 'completed',
    evidenceIds,
    warnings: artifact.warnings,
    suppression,
    ...(hasReviewIssue ? { reasonCode: reviewReason ?? 'partial_or_stale_contact_response' } : { artifact }),
  }
}
