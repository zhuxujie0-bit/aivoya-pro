import type { TradeActivitySnapshot } from '@aivoya/contracts'
import { z } from 'zod'

import type { DatabaseClient } from '../client.js'
import { Prisma } from '../generated/prisma/client.js'

const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const identity = z.object({ providerId: z.string().min(1).max(256), providerRequestId: z.string().min(1).max(256) }).strict()

const persistSchema = z.object({
  tenantId: z.string().uuid(),
  shadowRunId: z.string().min(1).max(128),
  jobId: z.string().uuid(),
  requestFingerprint: sha256,
  startedAt: z.coerce.date(),
  providerOutcomes: z.array(identity.extend({ outcome: z.string().min(1).max(32), observedAt: z.coerce.date(), rawPayloadSha256: sha256 }).strict()),
  evidence: z.array(identity.extend({ tenantId: z.string().uuid(), canonicalEvidenceId: z.string().min(1).max(256), rawPayloadSha256: sha256 }).strict()),
  resolutionDecisions: z.array(identity.extend({ decisionKey: z.string().min(1).max(256), decision: z.string().min(1).max(64), duplicateOfEntityId: z.string().min(1).max(256).optional(), evidenceIds: z.array(z.string().min(1).max(256)) }).strict()),
  tradeSnapshots: z.array(identity.extend({
    companyId: z.string().uuid(), evaluatedAt: z.string().datetime({ offset: true }), trend: z.enum(['increasing', 'stable', 'declining', 'unknown']), activeBuyingIntent: z.literal('UNKNOWN'), confidence: z.number().min(0).max(1), evidenceRefs: z.array(z.string().min(1)), gaps: z.array(z.string()), lastRelevantShipmentAt: z.string().date().optional(), shipmentsLast30Days: z.number().int().nonnegative().optional(), shipmentsLast90Days: z.number().int().nonnegative().optional(), shipmentsPrior90Days: z.number().int().nonnegative().optional(),
  }).strict()),
  legacyComparisons: z.array(identity.extend({ comparisonKey: z.string().min(1).max(256), outcome: z.string().min(1).max(64), evidenceIds: z.array(z.string().min(1).max(256)) }).strict()),
}).strict()

export type SearchOrchestrationShadowPersistInput = Readonly<z.input<typeof persistSchema>>
export type SearchOrchestrationShadowPersistResult = Readonly<{ shadowRunId: string; replayed: boolean }>

/** Internal, append-only telemetry sidecar. It stores references and hashes, never provider payloads. */
export class SearchOrchestrationShadowStore {
  constructor(private readonly prisma: DatabaseClient) {}

  async persist(input: SearchOrchestrationShadowPersistInput): Promise<SearchOrchestrationShadowPersistResult> {
    const parsed = persistSchema.parse(input)
    const payloadFingerprint = fingerprint(parsed)
    assertEvidenceClosure(parsed.tenantId, parsed.evidence, parsed.resolutionDecisions, parsed.tradeSnapshots, parsed.legacyComparisons)
    assertProviderIdentityClosure(parsed)

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${parsed.tenantId}, true)`
      const existing = await tx.searchOrchestrationShadowRun.findUnique({
        where: { tenantId_id: { tenantId: parsed.tenantId, id: parsed.shadowRunId } },
        select: { jobId: true, requestFingerprint: true, payloadFingerprint: true, startedAt: true },
      })
      if (existing) {
        if (existing.jobId !== parsed.jobId || existing.requestFingerprint !== parsed.requestFingerprint || existing.payloadFingerprint !== payloadFingerprint || existing.startedAt.getTime() !== parsed.startedAt.getTime()) {
          throw new Error('shadow run identity conflict')
        }
        return { shadowRunId: parsed.shadowRunId, replayed: true }
      }

      const insertedRun = await tx.searchOrchestrationShadowRun.createMany({ data: [{
          id: parsed.shadowRunId, tenantId: parsed.tenantId, jobId: parsed.jobId,
          requestFingerprint: parsed.requestFingerprint, payloadFingerprint, startedAt: parsed.startedAt,
        }], skipDuplicates: true })
      if (insertedRun.count === 0) {
        const concurrent = await tx.searchOrchestrationShadowRun.findUnique({
          where: { tenantId_id: { tenantId: parsed.tenantId, id: parsed.shadowRunId } },
          select: { jobId: true, requestFingerprint: true, payloadFingerprint: true, startedAt: true },
        })
        if (!concurrent || concurrent.jobId !== parsed.jobId || concurrent.requestFingerprint !== parsed.requestFingerprint || concurrent.payloadFingerprint !== payloadFingerprint || concurrent.startedAt.getTime() !== parsed.startedAt.getTime()) {
          throw new Error('shadow run identity conflict')
        }
        return { shadowRunId: parsed.shadowRunId, replayed: true }
      }
      await tx.searchOrchestrationShadowProviderAttempt.createMany({ data: parsed.providerOutcomes.map((attempt) => ({
        tenantId: parsed.tenantId, shadowRunId: parsed.shadowRunId, ...attempt,
      })), skipDuplicates: true })
      await tx.searchOrchestrationShadowRawEvidenceReference.createMany({ data: parsed.evidence.map((evidence) => ({
        tenantId: parsed.tenantId, shadowRunId: parsed.shadowRunId, providerId: evidence.providerId,
        providerRequestId: evidence.providerRequestId, canonicalEvidenceId: evidence.canonicalEvidenceId,
        rawPayloadSha256: evidence.rawPayloadSha256,
      })), skipDuplicates: true })
      await tx.searchOrchestrationShadowEntityResolutionDecision.createMany({ data: parsed.resolutionDecisions.map((decision) => ({
        tenantId: parsed.tenantId, shadowRunId: parsed.shadowRunId, providerId: decision.providerId,
        providerRequestId: decision.providerRequestId, decisionKey: decision.decisionKey, decision: decision.decision,
        duplicateOfEntityId: decision.duplicateOfEntityId ?? null, evidenceIds: decision.evidenceIds,
      })), skipDuplicates: true })
      await tx.searchOrchestrationShadowTradeSnapshot.createMany({ data: parsed.tradeSnapshots.map(({ providerId, providerRequestId, ...snapshot }) => ({
        tenantId: parsed.tenantId, shadowRunId: parsed.shadowRunId, providerId, providerRequestId,
        companyId: snapshot.companyId, evaluatedAt: new Date(snapshot.evaluatedAt), snapshot: snapshot as Prisma.InputJsonValue,
      })), skipDuplicates: true })
      await tx.searchOrchestrationShadowLegacyComparisonResult.createMany({ data: parsed.legacyComparisons.map((comparison) => ({
        tenantId: parsed.tenantId, shadowRunId: parsed.shadowRunId, ...comparison,
      })), skipDuplicates: true })
      return { shadowRunId: parsed.shadowRunId, replayed: false }
    })
  }
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex')
}

function canonicalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, canonicalize(entry)]))
  }
  return value
}

function assertProviderIdentityClosure(input: z.output<typeof persistSchema>): void {
  const attempts = new Set(input.providerOutcomes.map(({ providerId, providerRequestId }) => `${providerId}\u0000${providerRequestId}`))
  for (const record of [...input.evidence, ...input.resolutionDecisions, ...input.tradeSnapshots, ...input.legacyComparisons]) {
    if (!attempts.has(`${record.providerId}\u0000${record.providerRequestId}`)) throw new Error('provider request is outside the shadow run')
  }
}

function assertEvidenceClosure(
  tenantId: string,
  evidence: z.output<typeof persistSchema>['evidence'],
  decisions: z.output<typeof persistSchema>['resolutionDecisions'],
  snapshots: Array<Pick<TradeActivitySnapshot, 'evidenceRefs'>>,
  comparisons: z.output<typeof persistSchema>['legacyComparisons'],
): void {
  const evidenceIds = new Set<string>()
  for (const record of evidence) {
    if (record.tenantId !== tenantId) throw new Error('evidence tenant does not match shadow run tenant')
    evidenceIds.add(record.canonicalEvidenceId)
  }
  for (const refs of [...decisions.map(({ evidenceIds }) => evidenceIds), ...snapshots.map(({ evidenceRefs }) => evidenceRefs), ...comparisons.map(({ evidenceIds }) => evidenceIds)]) {
    for (const evidenceId of refs) if (!evidenceIds.has(evidenceId)) throw new Error('evidence is outside the shadow run closure')
  }
}
import { createHash } from 'node:crypto'
