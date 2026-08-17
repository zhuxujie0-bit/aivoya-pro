import {
  canonicalCandidateCompanySchema,
  discoveryRunDefinitionSchema,
  rawDiscoveryEvidenceSchema,
  type CanonicalCandidateCompany,
  type DiscoveryRunDefinition,
  type RawDiscoveryEvidence,
} from '@aivoya/contracts'
import { Prisma, type Prisma as PrismaTypes } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'

export type DiscoveryStoreErrorCode =
  | 'DISCOVERY_SCOPE_MISMATCH'
  | 'DISCOVERY_RUN_NOT_FOUND'
  | 'DISCOVERY_REQUEST_NOT_FOUND'
  | 'DISCOVERY_REQUEST_RUN_MISMATCH'
  | 'DISCOVERY_RAW_EVIDENCE_CONFLICT'
  | 'DISCOVERY_CANDIDATE_RUN_MISMATCH'

export class DiscoveryStoreError extends Error {
  constructor(readonly code: DiscoveryStoreErrorCode) {
    super(code)
    this.name = 'DiscoveryStoreError'
  }
}

export type PersistDiscoveryInput = Readonly<{
  discoveryRequestId?: string
  evidence: readonly RawDiscoveryEvidence[]
  run: DiscoveryRunDefinition
  candidates: readonly CanonicalCandidateCompany[]
}>

export type PersistDiscoveryResult = Readonly<{
  replayed: boolean
  runId: string
  candidateIds: readonly string[]
}>

const RUN_INCLUDE = {
  providerRequests: {
    orderBy: [{ providerId: 'asc' }, { providerRequestId: 'asc' }],
    include: { evidenceLinks: { orderBy: { rawEvidenceId: 'asc' } } },
  },
} satisfies PrismaTypes.BuyerDiscoveryRunInclude

const CANDIDATE_INCLUDE = {
  providerIdentities: {
    orderBy: [{ providerId: 'asc' }, { providerCompanyId: 'asc' }, { providerListingId: 'asc' }, { providerTradeBuyerId: 'asc' }],
    include: { evidenceLinks: { orderBy: [{ rawEvidenceId: 'asc' }, { role: 'asc' }] } },
  },
  facts: { orderBy: { key: 'asc' }, include: { evidenceLinks: { orderBy: [{ rawEvidenceId: 'asc' }, { role: 'asc' }] } } },
  conflicts: { orderBy: { field: 'asc' }, include: { evidenceLinks: { orderBy: [{ rawEvidenceId: 'asc' }, { role: 'asc' }] } } },
  provenanceEvidence: { orderBy: { rawEvidenceId: 'asc' } },
} satisfies PrismaTypes.BuyerDiscoveryCandidateInclude

const RAW_EVIDENCE_SELECT = {
  id: true,
  tenantId: true,
  providerId: true,
  providerRecordId: true,
  payload: true,
  payloadSha256: true,
  evidenceReferenceKind: true,
  evidenceSourceType: true,
  evidenceSourceId: true,
  evidenceClaim: true,
  evidenceCapturedAt: true,
  evidenceObservedAt: true,
  evidenceExpiresAt: true,
  evidenceConfidence: true,
  evidenceCritical: true,
  retrievedAt: true,
  observedAt: true,
  sourceUri: true,
  license: true,
} satisfies PrismaTypes.BuyerDiscoveryRawEvidenceSelect

export class DiscoveryStore {
  async persist(
    tx: PrismaTypes.TransactionClient,
    context: TenantTransactionContext,
    input: PersistDiscoveryInput,
  ): Promise<PersistDiscoveryResult> {
    const run = discoveryRunDefinitionSchema.parse(input.run)
    const evidence = input.evidence.map((item) => rawDiscoveryEvidenceSchema.parse(item))
    const candidates = input.candidates.map((item) => canonicalCandidateCompanySchema.parse(item))
    assertScope(context, run, evidence, candidates)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${context.tenantId}:${run.id}`}, ${0n}))`

    if (input.discoveryRequestId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${context.tenantId}:discovery-request:${input.discoveryRequestId}`}, ${0n}))`
      const request = await tx.buyerDiscoveryRequest.findFirst({
        where: { tenantId: context.tenantId, id: input.discoveryRequestId },
        select: { id: true },
      })
      if (!request) throw new DiscoveryStoreError('DISCOVERY_REQUEST_NOT_FOUND')
      const requestRun = await tx.buyerDiscoveryRun.findFirst({
        where: { tenantId: context.tenantId, discoveryRequestId: input.discoveryRequestId },
        select: { id: true },
      })
      if (requestRun && requestRun.id !== run.id) {
        throw new DiscoveryStoreError('DISCOVERY_REQUEST_RUN_MISMATCH')
      }
    }

    const existingRun = await tx.buyerDiscoveryRun.findFirst({
      where: { tenantId: context.tenantId, id: run.id },
      select: { fingerprint: true, discoveryRequestId: true },
    })
    if (existingRun) {
      if (existingRun.fingerprint !== run.fingerprint) throw new DiscoveryStoreError('DISCOVERY_RAW_EVIDENCE_CONFLICT')
      if (existingRun.discoveryRequestId !== (input.discoveryRequestId ?? null)) {
        throw new DiscoveryStoreError('DISCOVERY_REQUEST_RUN_MISMATCH')
      }
    }

    let created = false
    for (const item of evidence) {
      const existing = await tx.buyerDiscoveryRawEvidence.findFirst({
        where: { tenantId: context.tenantId, id: item.id },
        select: { payloadSha256: true, providerId: true, providerRecordId: true, retrievedAt: true },
      })
      if (existing) {
        if (existing.payloadSha256 !== item.payloadSha256 || existing.providerId !== item.providerId
          || existing.providerRecordId !== item.providerRecordId || existing.retrievedAt.toISOString() !== item.retrievedAt) {
          throw new DiscoveryStoreError('DISCOVERY_RAW_EVIDENCE_CONFLICT')
        }
        continue
      }
      await tx.buyerDiscoveryRawEvidence.create({ data: rawEvidenceCreate(item) })
      created = true
    }

    if (!existingRun) {
      await tx.buyerDiscoveryRun.create({ data: {
        id: run.id, tenantId: context.tenantId,
        ...(input.discoveryRequestId ? { discoveryRequestId: input.discoveryRequestId } : {}),
        fingerprint: run.fingerprint,
        productQualificationProfileVersion: run.productQualificationProfileVersion,
        productQualificationProfileFingerprint: run.productQualificationProfileFingerprint,
        searchStrategyVersion: run.searchStrategyVersion,
        searchStrategyFingerprint: run.searchStrategyFingerprint,
        startedAt: new Date(run.startedAt),
        ...(run.completedAt ? { completedAt: new Date(run.completedAt) } : {}),
        warnings: run.warnings as PrismaTypes.InputJsonValue,
        providerRequests: { create: run.providerRequests.map((request) => ({
          providerId: request.providerId,
          providerRequestId: request.providerRequestId, requestFingerprint: request.requestFingerprint,
          requestedAt: new Date(request.requestedAt),
          evidenceLinks: { create: request.rawEvidenceRefs.map((reference) => ({
            rawEvidenceId: reference.rawEvidenceId,
          })) },
        })) },
      } })
      created = true
    }

    for (const candidate of candidates) {
      const existing = await tx.buyerDiscoveryCandidate.findFirst({
        where: { tenantId: context.tenantId, id: candidate.id }, select: { fingerprint: true, discoveryRunId: true },
      })
      if (existing) {
        if (existing.fingerprint !== candidate.fingerprint || existing.discoveryRunId !== run.id) {
          throw new DiscoveryStoreError('DISCOVERY_CANDIDATE_RUN_MISMATCH')
        }
        continue
      }
      await tx.buyerDiscoveryCandidate.create({ data: candidateCreate(candidate) })
      created = true
    }
    return { replayed: !created, runId: run.id, candidateIds: candidates.map(({ id }) => id) }
  }

  async getRun(tx: PrismaTypes.TransactionClient, runId: string): Promise<DiscoveryRunDefinition | null> {
    const row = await tx.buyerDiscoveryRun.findFirst({ where: { id: runId }, include: RUN_INCLUDE })
    return row ? hydrateRun(row) : null
  }

  async listCandidates(tx: PrismaTypes.TransactionClient, discoveryRunId: string): Promise<CanonicalCandidateCompany[]> {
    const rows = await tx.buyerDiscoveryCandidate.findMany({
      where: { discoveryRunId }, orderBy: { id: 'asc' }, include: CANDIDATE_INCLUDE,
    })
    return rows.map(hydrateCandidate)
  }

  async getCandidateSnapshot(
    tx: PrismaTypes.TransactionClient,
    candidateId: string,
  ): Promise<{ candidate: CanonicalCandidateCompany; evidence: RawDiscoveryEvidence[] } | null> {
    const row = await tx.buyerDiscoveryCandidate.findFirst({
      where: { id: candidateId },
      include: CANDIDATE_INCLUDE,
    })
    if (!row) return null

    const candidate = hydrateCandidate(row)
    const evidenceIds = candidateEvidenceIds(candidate)
    const evidenceRows = await tx.buyerDiscoveryRawEvidence.findMany({
      where: { tenantId: row.tenantId, id: { in: [...evidenceIds] } },
      select: RAW_EVIDENCE_SELECT,
    })
    const evidence = evidenceRows
      .map(hydrateRawEvidence)
      .sort((left, right) => compareCodeUnits(left.id, right.id))
    return { candidate, evidence }
  }

  async countCandidates(tx: PrismaTypes.TransactionClient, discoveryRunId: string): Promise<number> {
    return tx.buyerDiscoveryCandidate.count({ where: { discoveryRunId } })
  }
}

function assertScope(
  context: TenantTransactionContext,
  run: DiscoveryRunDefinition,
  evidence: readonly RawDiscoveryEvidence[],
  candidates: readonly CanonicalCandidateCompany[],
): void {
  if (run.tenantId !== context.tenantId || evidence.some(({ tenantId }) => tenantId !== context.tenantId)) {
    throw new DiscoveryStoreError('DISCOVERY_SCOPE_MISMATCH')
  }
  const evidenceIds = new Set(evidence.map(({ id }) => id))
  for (const request of run.providerRequests) {
    for (const reference of request.rawEvidenceRefs) {
      if (reference.tenantId !== context.tenantId || !evidenceIds.has(reference.rawEvidenceId)) {
        throw new DiscoveryStoreError('DISCOVERY_SCOPE_MISMATCH')
      }
    }
  }
  for (const candidate of candidates) {
    if (candidate.tenantId !== context.tenantId || candidate.discoveryRunId !== run.id) {
      throw new DiscoveryStoreError('DISCOVERY_CANDIDATE_RUN_MISMATCH')
    }
    for (const reference of candidate.provenance.evidenceRefs) {
      if (reference.tenantId !== context.tenantId || !evidenceIds.has(reference.rawEvidenceId)) {
        throw new DiscoveryStoreError('DISCOVERY_SCOPE_MISMATCH')
      }
    }
  }
}

function rawEvidenceCreate(item: RawDiscoveryEvidence): PrismaTypes.BuyerDiscoveryRawEvidenceCreateArgs['data'] {
  return {
    id: item.id, tenantId: item.tenantId, providerId: item.providerId, providerRecordId: item.providerRecordId,
    payload: item.payload as PrismaTypes.InputJsonValue, payloadSha256: item.payloadSha256,
    evidenceReferenceKind: item.evidence.referenceKind, evidenceSourceType: item.evidence.sourceType,
    evidenceSourceId: item.evidence.sourceId, evidenceClaim: item.evidence.claim,
    evidenceCapturedAt: new Date(item.evidence.capturedAt),
    ...(item.evidence.observedAt ? { evidenceObservedAt: new Date(item.evidence.observedAt) } : {}),
    ...(item.evidence.expiresAt ? { evidenceExpiresAt: new Date(item.evidence.expiresAt) } : {}),
    evidenceConfidence: item.evidence.confidence, evidenceCritical: item.evidence.critical,
    retrievedAt: new Date(item.retrievedAt), ...(item.observedAt ? { observedAt: new Date(item.observedAt) } : {}),
    ...(item.sourceUri ? { sourceUri: item.sourceUri } : {}), ...(item.license ? { license: item.license } : {}),
  }
}

function candidateCreate(candidate: CanonicalCandidateCompany): PrismaTypes.BuyerDiscoveryCandidateCreateArgs['data'] {
  return {
    id: candidate.id, tenantId: candidate.tenantId, discoveryRunId: candidate.discoveryRunId,
    fingerprint: candidate.fingerprint, ...(candidate.resolvedCompanyId ? { resolvedCompanyId: candidate.resolvedCompanyId } : {}),
    discoveredAt: new Date(candidate.discoveredAt), warnings: candidate.warnings as PrismaTypes.InputJsonValue,
    providerIdentities: { create: candidate.providerIdentities.map((identity) => ({
      providerId: identity.providerId, state: identity.state,
      confidence: requiredConfidence(identity.confidence), ...(identity.providerCompanyId ? { providerCompanyId: identity.providerCompanyId } : {}),
      ...(identity.providerListingId ? { providerListingId: identity.providerListingId } : {}),
      ...(identity.providerTradeBuyerId ? { providerTradeBuyerId: identity.providerTradeBuyerId } : {}),
      ...(identity.derivation ? { derivationRuleId: identity.derivation.ruleId } : {}),
      ...(identity.contradiction ? { contradictionReason: identity.contradiction.reason } : {}),
      evidenceLinks: { create: evidenceRoleLinks(identity.evidenceRefs, identity.derivation?.inputEvidenceRefs, identity.contradiction?.evidenceRefs, identity.provenance.evidenceRefs) },
    })) },
    facts: { create: candidate.facts.map((fact) => ({
      key: fact.key, state: fact.state, hasValue: fact.value !== undefined,
      ...(fact.value === undefined ? {} : { value: jsonValue(fact.value) }), explanation: fact.explanation,
      ...(fact.derivation ? { derivationRuleId: fact.derivation.ruleId } : {}),
      ...(fact.contradiction ? { contradictionReason: fact.contradiction.reason } : {}),
      evidenceLinks: { create: evidenceRoleLinks(fact.evidenceRefs, fact.derivation?.inputEvidenceRefs, fact.contradiction?.evidenceRefs) },
    })) },
    conflicts: { create: candidate.conflicts.map((conflict) => ({
      field: conflict.field, severity: conflict.severity, resolution: conflict.resolution,
      explanation: conflict.explanation,
      evidenceLinks: { create: conflict.evidenceRefs.map((reference) => ({ rawEvidenceId: reference.rawEvidenceId, role: 'CONTRADICTING' as const })) },
    })) },
    provenanceEvidence: { create: candidate.provenance.evidenceRefs.map((reference) => ({ rawEvidenceId: reference.rawEvidenceId })) },
  }
}

function evidenceRoleLinks(
  supporting: readonly { rawEvidenceId: string }[],
  derivation: readonly { rawEvidenceId: string }[] = [],
  contradicting: readonly { rawEvidenceId: string }[] = [],
  provenance: readonly { rawEvidenceId: string }[] = [],
) {
  return [
    ...supporting.map(({ rawEvidenceId }) => ({ rawEvidenceId, role: 'SUPPORTING' as const })),
    ...derivation.map(({ rawEvidenceId }) => ({ rawEvidenceId, role: 'DERIVATION_INPUT' as const })),
    ...contradicting.map(({ rawEvidenceId }) => ({ rawEvidenceId, role: 'CONTRADICTING' as const })),
    ...provenance.map(({ rawEvidenceId }) => ({ rawEvidenceId, role: 'PROVENANCE' as const })),
  ]
}

function jsonValue(value: unknown): PrismaTypes.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : value as PrismaTypes.InputJsonValue
}

function requiredConfidence(value: number | undefined): number {
  if (value === undefined) throw new DiscoveryStoreError('DISCOVERY_RAW_EVIDENCE_CONFLICT')
  return value
}

function hydrateRun(row: PrismaTypes.BuyerDiscoveryRunGetPayload<{ include: typeof RUN_INCLUDE }>): DiscoveryRunDefinition {
  return discoveryRunDefinitionSchema.parse({
    schemaVersion: 'buyer-discovery/run-v1', id: row.id, fingerprint: row.fingerprint, tenantId: row.tenantId,
    productQualificationProfileVersion: row.productQualificationProfileVersion,
    productQualificationProfileFingerprint: row.productQualificationProfileFingerprint,
    searchStrategyVersion: row.searchStrategyVersion, searchStrategyFingerprint: row.searchStrategyFingerprint,
    startedAt: row.startedAt.toISOString(), ...(row.completedAt ? { completedAt: row.completedAt.toISOString() } : {}),
    providerRequests: row.providerRequests.map((request) => ({
      tenantId: row.tenantId, providerId: request.providerId, providerRequestId: request.providerRequestId,
      requestFingerprint: request.requestFingerprint, requestedAt: request.requestedAt.toISOString(),
      rawEvidenceRefs: references(row.tenantId, request.evidenceLinks),
    })), warnings: row.warnings,
  })
}

function hydrateRawEvidence(
  row: PrismaTypes.BuyerDiscoveryRawEvidenceGetPayload<{ select: typeof RAW_EVIDENCE_SELECT }>,
): RawDiscoveryEvidence {
  return rawDiscoveryEvidenceSchema.parse({
    schemaVersion: 'discovery-evidence/raw-v1',
    id: row.id,
    tenantId: row.tenantId,
    providerId: row.providerId,
    providerRecordId: row.providerRecordId,
    payload: row.payload,
    payloadSha256: row.payloadSha256,
    retrievedAt: row.retrievedAt.toISOString(),
    ...(row.observedAt ? { observedAt: row.observedAt.toISOString() } : {}),
    ...(row.sourceUri ? { sourceUri: row.sourceUri } : {}),
    ...(row.license ? { license: row.license } : {}),
    evidence: {
      id: row.id,
      tenantId: row.tenantId,
      referenceKind: row.evidenceReferenceKind,
      sourceType: row.evidenceSourceType,
      sourceId: row.evidenceSourceId,
      claim: row.evidenceClaim,
      capturedAt: row.evidenceCapturedAt.toISOString(),
      ...(row.evidenceObservedAt ? { observedAt: row.evidenceObservedAt.toISOString() } : {}),
      ...(row.evidenceExpiresAt ? { expiresAt: row.evidenceExpiresAt.toISOString() } : {}),
      confidence: row.evidenceConfidence,
      critical: row.evidenceCritical,
    },
  })
}

function candidateEvidenceIds(candidate: CanonicalCandidateCompany): Set<string> {
  const ids = new Set<string>()
  const add = (references: readonly { rawEvidenceId: string }[]) => {
    for (const reference of references) ids.add(reference.rawEvidenceId)
  }
  add(candidate.provenance.evidenceRefs)
  for (const identity of candidate.providerIdentities) {
    add(identity.evidenceRefs)
    add(identity.provenance.evidenceRefs)
    if (identity.derivation) add(identity.derivation.inputEvidenceRefs)
    if (identity.contradiction) add(identity.contradiction.evidenceRefs)
  }
  for (const fact of candidate.facts) {
    add(fact.evidenceRefs)
    if (fact.derivation) add(fact.derivation.inputEvidenceRefs)
    if (fact.contradiction) add(fact.contradiction.evidenceRefs)
  }
  for (const conflict of candidate.conflicts) add(conflict.evidenceRefs)
  return ids
}

function hydrateCandidate(row: PrismaTypes.BuyerDiscoveryCandidateGetPayload<{ include: typeof CANDIDATE_INCLUDE }>): CanonicalCandidateCompany {
  return canonicalCandidateCompanySchema.parse({
    schemaVersion: 'candidate-company/v1', id: row.id, fingerprint: row.fingerprint, tenantId: row.tenantId,
    ...(row.resolvedCompanyId ? { resolvedCompanyId: row.resolvedCompanyId } : {}), discoveryRunId: row.discoveryRunId,
    discoveredAt: row.discoveredAt.toISOString(),
    providerIdentities: row.providerIdentities.map((identity) => ({
      tenantId: row.tenantId, providerId: identity.providerId, state: identity.state, confidence: identity.confidence,
      ...(identity.providerCompanyId ? { providerCompanyId: identity.providerCompanyId } : {}),
      ...(identity.providerListingId ? { providerListingId: identity.providerListingId } : {}),
      ...(identity.providerTradeBuyerId ? { providerTradeBuyerId: identity.providerTradeBuyerId } : {}),
      evidenceRefs: references(row.tenantId, identity.evidenceLinks.filter(({ role }) => role !== 'PROVENANCE')),
      ...(identity.derivationRuleId ? { derivation: { ruleId: identity.derivationRuleId, inputEvidenceRefs: references(row.tenantId, identity.evidenceLinks.filter(({ role }) => role === 'DERIVATION_INPUT')) } } : {}),
      ...(identity.contradictionReason ? { contradiction: { reason: identity.contradictionReason, evidenceRefs: references(row.tenantId, identity.evidenceLinks.filter(({ role }) => role === 'CONTRADICTING')) } } : {}),
      provenance: { evidenceRefs: references(row.tenantId, identity.evidenceLinks.filter(({ role }) => role === 'PROVENANCE')) },
    })),
    facts: row.facts.map((fact) => ({
      key: fact.key, state: fact.state, ...(fact.hasValue ? { value: fact.value } : {}), explanation: fact.explanation,
      evidenceRefs: references(row.tenantId, fact.evidenceLinks),
      ...(fact.derivationRuleId ? { derivation: { ruleId: fact.derivationRuleId, inputEvidenceRefs: references(row.tenantId, fact.evidenceLinks.filter(({ role }) => role === 'DERIVATION_INPUT')) } } : {}),
      ...(fact.contradictionReason ? { contradiction: { reason: fact.contradictionReason, evidenceRefs: references(row.tenantId, fact.evidenceLinks.filter(({ role }) => role === 'CONTRADICTING')) } } : {}),
    })),
    conflicts: row.conflicts.map((conflict) => ({
      field: conflict.field, severity: conflict.severity, resolution: conflict.resolution, explanation: conflict.explanation,
      evidenceRefs: references(row.tenantId, conflict.evidenceLinks),
    })),
    provenance: { tenantId: row.tenantId, discoveryRunId: row.discoveryRunId, evidenceRefs: references(row.tenantId, row.provenanceEvidence) },
    warnings: row.warnings,
  })
}

function references(tenantId: string, links: readonly { rawEvidenceId: string }[]) {
  return [...new Set(links.map(({ rawEvidenceId }) => rawEvidenceId))]
    .sort(compareCodeUnits)
    .map((rawEvidenceId) => ({ tenantId, rawEvidenceId }))
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
