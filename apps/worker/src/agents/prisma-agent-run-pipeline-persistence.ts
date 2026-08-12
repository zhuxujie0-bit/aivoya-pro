import { randomUUID } from 'node:crypto'

import {
  AgentReflectionStore,
  ActiveTenantCatalog,
  AgentRunContextManifestStore,
  AgentRunJournalStore,
  AgentRunSummaryStore,
  agentRunContentHash,
  EventStore,
  getPrismaClient,
  type DatabaseClient,
  type Prisma,
} from '@aivoya/database'
import { agentRunSignalAuthorizedPayloadSchema } from '@aivoya/contracts'

const journals = new AgentRunJournalStore()
const manifests = new AgentRunContextManifestStore(journals)
const summaries = new AgentRunSummaryStore()
const reflections = new AgentReflectionStore()

export class PrismaAgentRunPipelinePersistence {
  private readonly recoveryLeaseOwner: string
  private recoveryTenantOffset = 0
  private signalTenantOffset = 0

  constructor(
    private readonly agentId: string,
    private readonly database: DatabaseClient = getPrismaClient(),
    private readonly events = new EventStore(),
    private readonly tenants = new ActiveTenantCatalog(database),
    recoveryLeaseOwner?: string,
  ) {
    this.recoveryLeaseOwner = recoveryLeaseOwner ?? `agent-run-recovery-${randomUUID()}`
  }

  async start(input: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, unknown>>> {
    const identity = identityFrom(input, this.agentId)
    return this.transaction(identity, async (tx) => (await journals.createRun(tx, {
      id: string(input.id), tenantId: identity.tenantId, agentId: this.agentId,
      actorKind: 'LONG_LIVED', runKey: string(input.runKey), chainId: string(input.chainId),
      goal: string(input.goal), profileVersion: string(input.profileVersion),
      profileDigest: string(input.profileDigest), tuningVersion: string(input.tuningVersion),
      runtimeVersion: string(input.runtimeVersion), startedAt: date(input.startedAt),
      ...optionalString(input, 'taskId'), ...optionalString(input, 'projectId'),
      ...optionalString(input, 'entityType'), ...optionalString(input, 'entityId'),
      ...optionalString(input, 'jobId'), ...optionalNumber(input, 'jobGeneration'),
      ...optionalNumber(input, 'jobAttemptNumber'),
    })).run)
  }

  async loadRun(runKey: string, tenantId: string): Promise<Readonly<{
    id: string; tenantId: string; agentId: string; actorId: string
    profileVersion: string; tuningVersion: string
  }> | null> {
    return this.transaction({
      tenantId, actorId: '00000000-0000-4000-8000-000000000000',
    }, async (tx) => {
      const run = await tx.agentRun.findUnique({
        where: { tenantId_agentId_runKey: { tenantId, agentId: this.agentId, runKey } },
      })
      return run ? {
        id: run.id, tenantId: run.tenantId, agentId: run.agentId,
        actorId: '00000000-0000-4000-8000-000000000000',
        profileVersion: run.profileVersion, tuningVersion: run.tuningVersion,
      } : null
    })
  }

  async listRecoverable(limit: number): Promise<readonly Readonly<{
    run: Readonly<{
      id: string; tenantId: string; agentId: string; actorId: string
      profileVersion: string; tuningVersion: string
    }>
    terminal: Readonly<{
      status: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'BLOCKED' | 'ABORTED'
      outcome: 'SUCCESS' | 'FAILURE' | 'PARTIAL' | 'UNKNOWN'
      outputRefs: readonly unknown[]
      error?: Readonly<{ code: string; message: string }>
      signals: Readonly<{
        humanCorrection?: boolean; majorEventRef?: string
      }>
    }>
  }>[]> {
    const boundedLimit = Math.max(1, Math.min(limit, 100))
    const tenantIds = await this.tenants.listActiveTenantIds()
    if (tenantIds.length === 0) return []
    const orderedTenantIds = rotateTenantIds(tenantIds, this.recoveryTenantOffset)
    this.recoveryTenantOffset = (this.recoveryTenantOffset
      + Math.min(boundedLimit, tenantIds.length)) % tenantIds.length
    const perTenantLimit = Math.max(1, Math.floor(boundedLimit / tenantIds.length))
    const now = new Date()
    const leaseUntil = new Date(now.valueOf() + 5 * 60_000)
    const claimed = [] as Array<Awaited<ReturnType<DatabaseClient['agentRun']['findMany']>>[number] & {
      terminalPayload: unknown
    }>
    for (const tenantId of orderedTenantIds) {
      if (claimed.length >= boundedLimit) break
      try {
        const tenantRows = await this.transaction({
          tenantId, actorId: '00000000-0000-4000-8000-000000000000',
        }, async (tx) => {
          await reconcileCommittedSuccessfulRuns(
            tx, tenantId, this.agentId, Math.min(perTenantLimit, boundedLimit - claimed.length),
          )
          const candidates = await tx.agentRun.findMany({
            where: {
              agentId: this.agentId, status: { not: 'RUNNING' },
              recoveryAvailableAt: { lte: now },
              OR: [
                { recoveryLeaseUntil: null }, { recoveryLeaseUntil: { lt: now } },
              ],
              AND: [{ OR: [
                { summaries: { none: { kind: 'FINAL' } } },
                { reflections: { none: { reflectionKey: 'final' } } },
              ] }],
            },
            orderBy: [{ recoveryAvailableAt: 'asc' }, { finishedAt: 'asc' }],
            take: Math.min(perTenantLimit, boundedLimit - claimed.length),
          })
          const ids: string[] = []
          for (const candidate of candidates) {
            const result = await tx.agentRun.updateMany({
              where: {
                id: candidate.id, recoveryAvailableAt: { lte: now },
                OR: [{ recoveryLeaseUntil: null }, { recoveryLeaseUntil: { lt: now } }],
              },
              data: {
                recoveryLeaseOwner: this.recoveryLeaseOwner,
                recoveryLeaseUntil: leaseUntil,
                recoveryAttempts: { increment: 1 },
              },
            })
            if (result.count === 1) ids.push(candidate.id)
          }
          if (ids.length === 0) return []
          const rows = await tx.agentRun.findMany({ where: { id: { in: ids } } })
          return Promise.all(rows.map(async (row) => {
            const terminalEntry = await tx.agentRunJournalEntry.findFirst({
              where: { runId: row.id, kind: 'RUN_TERMINATED' },
              orderBy: { sequence: 'desc' }, select: { safePayload: true },
            })
            return { ...row, terminalPayload: terminalEntry?.safePayload }
          }))
        })
        claimed.push(...tenantRows)
      } catch (error) {
        // One unavailable tenant must not starve recovery for the remaining tenants.
        if (tenantIds.length === 1) throw error
      }
    }
    return claimed.flatMap((row) => {
      if (!row.businessOutcome || row.status === 'RUNNING') return []
      return [{
        run: {
          id: row.id, tenantId: row.tenantId, agentId: row.agentId,
          actorId: '00000000-0000-4000-8000-000000000000',
          profileVersion: row.profileVersion, tuningVersion: row.tuningVersion,
        },
        terminal: {
          status: row.status, outcome: row.businessOutcome, outputRefs: [],
          signals: recoverableSignalsFrom(row.terminalPayload),
          ...(row.safeErrorCode && row.safeErrorMessage ? {
            error: { code: row.safeErrorCode, message: row.safeErrorMessage },
          } : {}),
        },
      }]
    })
  }

  async markRecoveryFailed(item: Readonly<{ run: Readonly<{ id: string; tenantId: string; actorId: string }> }>): Promise<void> {
    await this.transaction(item.run, async (tx) => {
      const current = await tx.agentRun.findUnique({ where: { id: item.run.id }, select: {
        recoveryAttempts: true, recoveryLeaseOwner: true,
      } })
      if (!current || current.recoveryLeaseOwner !== this.recoveryLeaseOwner) return
      const delayMs = Math.min(60 * 60_000, 5_000 * (2 ** Math.min(current.recoveryAttempts - 1, 9)))
      await tx.agentRun.updateMany({
        where: { id: item.run.id, recoveryLeaseOwner: this.recoveryLeaseOwner },
        data: {
          recoveryLeaseOwner: null, recoveryLeaseUntil: null,
          recoveryAvailableAt: new Date(Date.now() + delayMs),
        },
      })
    })
  }

  async listAuthorizedSignals(limit: number): Promise<readonly Readonly<{
    eventId: string
    run: Readonly<{
      id: string; tenantId: string; agentId: string; actorId: string
      profileVersion: string; tuningVersion: string
    }>
  }>[]> {
    const boundedLimit = Math.max(1, Math.min(limit, 100))
    const result: Array<{ eventId: string; run: {
      id: string; tenantId: string; agentId: string; actorId: string
      profileVersion: string; tuningVersion: string
    } }> = []
    const tenantIds = await this.tenants.listActiveTenantIds()
    if (tenantIds.length === 0) return []
    const orderedTenantIds = rotateTenantIds(tenantIds, this.signalTenantOffset)
    this.signalTenantOffset = (this.signalTenantOffset + 1) % tenantIds.length
    const perTenantLimit = Math.max(1, Math.ceil(boundedLimit / tenantIds.length))
    for (const tenantId of orderedTenantIds) {
      if (result.length >= boundedLimit) break
      try {
        const selected = await this.transaction({
          tenantId, actorId: '00000000-0000-4000-8000-000000000000',
        }, async (tx) => {
        await tx.$executeRaw`
          INSERT INTO agent_run_signal_receipts (
            id, tenant_id, event_id, run_id, agent_id,
            event_actor_id, event_resource_version, event_occurred_at, event_payload, event_payload_hash,
            status, available_at, created_at, updated_at
          )
          SELECT gen_random_uuid(), se.tenant_id, se.event_id, se.aggregate_id,
            ${this.agentId}, se.actor_id, se.resource_version, se.occurred_at, se.public_payload,
            encode(sha256(convert_to(se.public_payload::text, 'UTF8')), 'hex'),
            'PENDING', statement_timestamp(), statement_timestamp(), statement_timestamp()
          FROM system_events se
          JOIN agent_runs ar ON ar.tenant_id = se.tenant_id AND ar.id = se.aggregate_id
          WHERE se.tenant_id = ${tenantId}::uuid
            AND se.name = 'agent.run.signal_authorized' AND se.aggregate_type = 'agent_run'
            AND se.expires_at > statement_timestamp() AND ar.agent_id = ${this.agentId}
          ON CONFLICT (tenant_id, event_id, agent_id) DO NOTHING
        `
        const receipts = await tx.$queryRaw<Array<{
          eventId: string; aggregateId: string
        }>>`
          SELECT receipt.event_id AS "eventId", receipt.run_id AS "aggregateId"
          FROM agent_run_signal_receipts receipt
          JOIN agent_runs ar ON ar.tenant_id = receipt.tenant_id AND ar.id = receipt.run_id
          WHERE receipt.tenant_id = ${tenantId}::uuid AND receipt.agent_id = ${this.agentId}
            AND ar.status <> 'RUNNING'::"AgentRunStatus"
            AND receipt.available_at <= statement_timestamp()
            AND (
              (receipt.status IN ('PENDING', 'FAILED')
                AND (receipt.lease_until IS NULL OR receipt.lease_until < statement_timestamp()))
              OR (receipt.status = 'PROCESSING' AND receipt.lease_until < statement_timestamp())
            )
          ORDER BY receipt.available_at, receipt.created_at
          FOR UPDATE SKIP LOCKED
          LIMIT ${Math.min(perTenantLimit, boundedLimit - result.length)}
        `
        const rows = []
        for (const event of receipts) {
          const claimed = await tx.agentRunSignalReceipt.updateMany({ where: {
            tenantId, eventId: event.eventId, agentId: this.agentId,
            status: { in: ['PENDING', 'FAILED', 'PROCESSING'] },
            OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
          }, data: {
            status: 'PROCESSING', attempts: { increment: 1 }, leaseOwner: this.recoveryLeaseOwner,
            leaseUntil: new Date(Date.now() + 5 * 60_000), failureCode: null,
          } })
          if (claimed.count !== 1) continue
          const run = await tx.agentRun.findFirst({ where: {
            id: event.aggregateId, agentId: this.agentId, status: { not: 'RUNNING' },
          } })
          if (run) rows.push({ eventId: event.eventId, run })
        }
          return rows
        })
        result.push(...selected.map(({ eventId, run }) => ({ eventId, run: {
          id: run.id, tenantId: run.tenantId, agentId: run.agentId,
          actorId: '00000000-0000-4000-8000-000000000000',
          profileVersion: run.profileVersion, tuningVersion: run.tuningVersion,
        } })))
      } catch {
        // One unavailable tenant must not starve signal reflection for other tenants.
      }
    }
    return result
  }

  async markSignalCompleted(item: Readonly<{ eventId: string; run: Readonly<{ tenantId: string; actorId: string }> }>) {
    await this.updateSignalReceipt(item, {
      status: 'COMPLETED', leaseOwner: null, leaseUntil: null, failureCode: null,
    })
  }

  async markSignalFailed(item: Readonly<{ eventId: string; run: Readonly<{ tenantId: string; actorId: string }> }>) {
    await this.transaction(item.run, async (tx) => {
      const receipt = await tx.agentRunSignalReceipt.findUnique({ where: {
        tenantId_eventId_agentId: {
          tenantId: item.run.tenantId, eventId: item.eventId, agentId: this.agentId,
        },
      } })
      if (!receipt || receipt.leaseOwner !== this.recoveryLeaseOwner) return
      const terminal = receipt.attempts >= 5
      await tx.agentRunSignalReceipt.update({ where: { id: receipt.id }, data: {
        status: terminal ? 'DEAD' : 'FAILED', leaseOwner: null, leaseUntil: null,
        failureCode: terminal ? 'SIGNAL_REFLECTION_PERMANENT_FAILURE' : 'SIGNAL_REFLECTION_RETRY',
        availableAt: new Date(Date.now() + Math.min(60 * 60_000, 5_000 * (2 ** receipt.attempts))),
      } })
    })
  }

  private async updateSignalReceipt(
    item: Readonly<{ eventId: string; run: Readonly<{ tenantId: string; actorId: string }> }>,
    data: Prisma.AgentRunSignalReceiptUpdateManyMutationInput,
  ) {
    await this.transaction(item.run, async (tx) => {
      await tx.agentRunSignalReceipt.updateMany({ where: {
        tenantId: item.run.tenantId, eventId: item.eventId, agentId: this.agentId,
        leaseOwner: this.recoveryLeaseOwner,
      }, data })
    })
  }

  async loadAuthorizedSignal(handle: Readonly<Record<string, unknown>>, eventId: string): Promise<Readonly<{
    run: Readonly<{ id: string; status: string; businessOutcome: string | null }>
    summary: Readonly<{
      id: string; majorEvent: boolean; contentHash: string; safeErrorCode: string | null
    }>
    signals: Readonly<{ humanCorrection: true; majorEventRef: string }>
  }>> {
    const run = handleIdentity(handle, this.agentId)
    const runId = string(handle.id)
    return this.transaction(run, async (tx) => {
      const stored = await tx.agentRun.findUniqueOrThrow({ where: { id: runId } })
      const summary = await tx.agentRunSummary.findFirstOrThrow({ where: {
        runId, kind: 'FINAL', summaryKey: 'final',
      } })
      const receipt = await tx.agentRunSignalReceipt.findUniqueOrThrow({ where: {
        tenantId_eventId_agentId: { tenantId: run.tenantId, eventId, agentId: this.agentId },
      } })
      const signals = { humanCorrection: true as const, majorEventRef: `system-event:${eventId}` }
      await verifiedSignalReceipt(tx, receipt, signals)
      return {
        run: { id: stored.id, status: stored.status, businessOutcome: stored.businessOutcome },
        summary: {
          id: summary.id, majorEvent: summary.majorEvent, contentHash: summary.contentHash,
          safeErrorCode: stored.safeErrorCode,
        }, signals,
      }
    })
  }

  async append(handle: Readonly<Record<string, unknown>>, input: Readonly<Record<string, unknown>>): Promise<void> {
    const run = handleIdentity(handle, this.agentId)
    const runId = string(handle.id)
    await this.transaction(run, async (tx) => {
      await journals.append(tx, {
        id: randomUUID(), tenantId: run.tenantId, runId,
        kind: string(input.kind) as Parameters<typeof journals.append>[1]['kind'],
        dedupeKey: string(input.dedupeKey),
        refs: (input.refs ?? []) as Parameters<typeof journals.append>[1]['refs'],
        safePayload: (input.safePayload ?? {}) as Readonly<Record<string, unknown>>,
        occurredAt: date(input.occurredAt),
      })
    })
  }

  async captureContext(handle: Readonly<Record<string, unknown>>, input: Readonly<Record<string, unknown>>): Promise<void> {
    const run = handleIdentity(handle, this.agentId)
    const runId = string(handle.id)
    await this.transaction(run, async (tx) => {
      await manifests.record(tx, {
        id: randomUUID(), tenantId: run.tenantId, runId,
        contextKey: string(input.contextKey),
        manifest: input.manifest as Readonly<Record<string, unknown>>,
        manifestHash: string(input.manifestHash), capturedAt: date(input.capturedAt),
      })
    })
  }

  async finishAndLoad(handle: Readonly<Record<string, unknown>>, input: Readonly<Record<string, unknown>>): Promise<Readonly<{
    run: Readonly<{
      id: string; goal: string; status: string; businessOutcome: string | null
      safeErrorCode: string | null; safeErrorMessage: string | null
    }>
    terminalSignals: ReturnType<typeof recoverableSignalsFrom>
    entries: readonly Readonly<{
      sequence: number; kind: string; phaseKey: string | null; refs: unknown
      safePayload: unknown; payloadHash: string; occurredAt: Date
    }>[]
  }>> {
    const run = handleIdentity(handle, this.agentId)
    const runId = string(handle.id)
    return this.transaction(run, async (tx) => {
      const signalRefs = await verifiedSignalReferences(
        tx, run.tenantId, runId, this.agentId, isRecord(input.signals) ? input.signals : {},
      )
      await journals.append(tx, {
        id: randomUUID(), tenantId: run.tenantId, runId, kind: 'RUN_TERMINATED',
        dedupeKey: 'run-terminated', refs: signalRefs,
        safePayload: {
          status: string(input.status), outcome: string(input.outcome),
          ...(isRecord(input.error) ? { errorCode: string(input.error.code) } : {}),
          ...(isRecord(input.signals) ? input.signals : {}),
        }, occurredAt: new Date(),
      })
      const current = await journals.getRun(tx, runId)
      if (!current) throw new Error('AGENT_RUN_NOT_FOUND')
      const expectedStatus = string(input.status)
      const expectedOutcome = string(input.outcome)
      const finished = current.status === 'RUNNING'
        ? await journals.finishRun(tx, {
          runId, status: expectedStatus as Parameters<typeof journals.finishRun>[1]['status'],
          businessOutcome: expectedOutcome as Parameters<typeof journals.finishRun>[1]['businessOutcome'],
          finishedAt: new Date(),
          ...(isRecord(input.error) ? {
            safeErrorCode: string(input.error.code), safeErrorMessage: string(input.error.message),
          } : {}),
        })
        : current
      if (finished.status !== expectedStatus || finished.businessOutcome !== expectedOutcome) {
        throw new Error('AGENT_RUN_TERMINAL_STATE_MISMATCH')
      }
      const entries = await journals.listEntries(tx, runId)
      const terminalEntry = entries.findLast((entry) => entry.kind === 'RUN_TERMINATED')
      return {
        run: {
          id: finished.id, goal: finished.goal, status: finished.status,
          businessOutcome: finished.businessOutcome,
          safeErrorCode: finished.safeErrorCode, safeErrorMessage: finished.safeErrorMessage,
        },
        terminalSignals: recoverableSignalsFrom(terminalEntry?.safePayload),
        entries,
      }
    })
  }

  async recordSummary(input: Readonly<Record<string, unknown>>): Promise<Readonly<{
    id: string; summary: unknown; contentHash: string
  }>> {
    const runId = string(input.runId)
    const run = identityFrom(input, this.agentId)
    return this.transaction(run, async (tx) => (await summaries.record(tx, {
      id: randomUUID(), tenantId: run.tenantId, runId,
      kind: string(input.kind) as 'PHASE' | 'FINAL', summaryKey: string(input.summaryKey),
      summaryVersion: string(input.summaryVersion),
      summary: input.summary as Readonly<Record<string, unknown>>,
      contentHash: string(input.contentHash), sourceManifestHash: string(input.sourceManifestHash),
      fromSequence: number(input.fromSequence), toSequence: number(input.toSequence),
      majorEvent: Boolean(input.majorEvent), generatedAt: date(input.generatedAt),
    })).summary)
  }

  async recordNotEligible(input: Readonly<Record<string, unknown>>): Promise<void> {
    const runId = string(input.runId)
    const run = identityFrom(input, this.agentId)
    await this.transaction(run, async (tx) => {
      await reflections.recordNotEligible(tx, {
        id: randomUUID(), tenantId: run.tenantId, runId,
        summaryId: string(input.summaryId), reflectionKey: string(input.reflectionKey),
        eligibilityCode: string(input.eligibilityCode), profileVersion: string(input.profileVersion),
        tuningVersion: string(input.tuningVersion), generatedAt: date(input.generatedAt),
      })
    })
  }

  async recordCompletedReflection(input: Readonly<Record<string, unknown>>): Promise<string> {
    const runId = string(input.runId)
    const run = identityFrom(input, this.agentId)
    return this.transaction(run, async (tx) => {
      const stored = await reflections.recordCompleted(tx, {
      id: string(input.id), tenantId: run.tenantId, runId,
      summaryId: string(input.summaryId), reflectionKey: string(input.reflectionKey),
      eligibilityCode: string(input.eligibilityCode), generatorVersion: string(input.generatorVersion),
      profileVersion: string(input.profileVersion), tuningVersion: string(input.tuningVersion),
      generatedAt: date(input.generatedAt),
      candidates: input.candidates as Parameters<typeof reflections.recordCompleted>[1]['candidates'],
      })
      const reflectionId = stored.reflection.id
      const existingEvent = await tx.systemEvent.findFirst({ where: {
        tenantId: run.tenantId, name: 'agent.reflection.completed',
        aggregateType: 'agent_reflection', aggregateId: reflectionId,
      } })
      if (!existingEvent) {
        await this.events.append(tx, {
          tenantId: run.tenantId, actorId: run.actorId, visibility: 'TENANT',
          name: 'agent.reflection.completed', schemaVersion: 1,
          aggregateType: 'agent_reflection', aggregateId: reflectionId,
          resourceVersion: 1, requestId: randomUUID(), occurredAt: new Date(),
          publicPayload: {
            reflectionId, summaryId: string(input.summaryId),
            candidateCount: (input.candidates as readonly unknown[]).length, agentId: this.agentId,
          },
        })
      }
      return reflectionId
    })
  }

  private transaction<T>(identity: { tenantId: string; actorId: string }, callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${identity.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.agent_id', ${this.agentId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${identity.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`
      return callback(tx)
    })
  }
}

function identityFrom(value: Readonly<Record<string, unknown>>, agentId: string) {
  if (string(value.agentId) !== agentId) throw new TypeError('AGENT_RUN_IDENTITY_MISMATCH')
  return { tenantId: string(value.tenantId), actorId: string(value.actorId) }
}
function handleIdentity(value: Readonly<Record<string, unknown>>, agentId: string) {
  return identityFrom(value, agentId)
}
function string(value: unknown): string { if (typeof value !== 'string') throw new TypeError('STRING_REQUIRED'); return value }
function number(value: unknown): number { if (typeof value !== 'number') throw new TypeError('NUMBER_REQUIRED'); return value }
function date(value: unknown): Date { const parsed = value instanceof Date ? value : new Date(string(value)); if (Number.isNaN(parsed.valueOf())) throw new TypeError('DATE_REQUIRED'); return parsed }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }
function optionalString(value: Readonly<Record<string, unknown>>, key: string) { return value[key] === undefined ? {} : { [key]: string(value[key]) } }
function optionalNumber(value: Readonly<Record<string, unknown>>, key: string) { return value[key] === undefined ? {} : { [key]: number(value[key]) } }

async function verifiedSignalReferences(
  tx: Prisma.TransactionClient,
  tenantId: string,
  runId: string,
  agentId: string,
  signals: Readonly<Record<string, unknown>>,
) {
  if (!hasExplicitSignal(signals)) return []
  if (typeof signals.majorEventRef !== 'string') throw new TypeError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
  const match = /^system-event:([0-9a-f-]{36})$/iu.exec(signals.majorEventRef)
  if (!match) throw new TypeError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
  const eventId = match[1]
  if (!eventId) throw new TypeError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
  const event = await tx.systemEvent.findFirst({
    where: { tenantId, eventId },
    select: {
      eventId: true, name: true, aggregateType: true, aggregateId: true, actorId: true,
      resourceVersion: true, publicPayload: true, occurredAt: true,
    },
  })
  if (!event || !isRecord(event.publicPayload)
    || event.publicPayload.runId !== runId || event.publicPayload.agentId !== agentId
    || !await authorizesReflectionSignals(tx, event, signals, runId, tenantId)) {
    throw new TypeError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
  }
  return [{
    kind: 'system-event', id: event.eventId, resourceVersion: event.resourceVersion,
    contentHash: agentRunContentHash(event.publicPayload), capturedAt: event.occurredAt.toISOString(),
  }]
}

async function authorizesReflectionSignals(
  tx: Prisma.TransactionClient,
  event: Readonly<{
    name: string; aggregateType: string; aggregateId: string; actorId: string | null; publicPayload: unknown
  }>,
  signals: Readonly<Record<string, unknown>>,
  runId: string,
  tenantId: string,
): Promise<boolean> {
  const parsed = agentRunSignalAuthorizedPayloadSchema.safeParse(event.publicPayload)
  if (!parsed.success) return false
  const payload = parsed.data
  const authorized = new Set(payload.reflectionSignals)
  if (signals.humanCorrection !== true
    || event.name !== 'agent.run.signal_authorized' || event.aggregateType !== 'agent_run'
    || event.aggregateId !== runId || !authorized.has('humanCorrection')
    || payload.authority !== 'HUMAN_REVISED_KNOWLEDGE' || !event.actorId) return false
  const version = await tx.knowledgeVersion.findFirst({ where: {
    id: payload.knowledgeVersionId, tenantId,
    entryId: payload.knowledgeEntryId,
    origin: 'HUMAN_REVISED', createdById: event.actorId, sourceAgentRunId: runId,
  }, include: { entry: { select: { productId: true } } } })
  const run = await tx.agentRun.findUnique({ where: { id: runId }, select: {
    entityType: true, entityId: true,
  } })
  return Boolean(version && run?.entityType === 'product' && run.entityId === version.entry.productId)
}

async function verifiedSignalReceipt(
  tx: Prisma.TransactionClient,
  receipt: Readonly<{
    id: string; tenantId: string; eventId: string; runId: string; agentId: string
    eventActorId: string | null; eventPayload: unknown; eventPayloadHash: string
  }>,
  signals: Readonly<Record<string, unknown>>,
): Promise<void> {
  const [integrity] = await tx.$queryRaw<Array<{ valid: boolean }>>`
    SELECT event_payload_hash = encode(sha256(convert_to(event_payload::text, 'UTF8')), 'hex') AS valid
    FROM agent_run_signal_receipts WHERE id = ${receipt.id}::uuid
  `
  if (!integrity?.valid || !isRecord(receipt.eventPayload)
    || receipt.eventPayload.runId !== receipt.runId
    || receipt.eventPayload.agentId !== receipt.agentId
    || !await authorizesReflectionSignals(tx, {
      name: 'agent.run.signal_authorized', aggregateType: 'agent_run', aggregateId: receipt.runId,
      actorId: receipt.eventActorId, publicPayload: receipt.eventPayload,
    }, signals, receipt.runId, receipt.tenantId)) {
    throw new TypeError('AGENT_RUN_SIGNAL_PROVENANCE_INVALID')
  }
}

function hasExplicitSignal(signals: Readonly<Record<string, unknown>>): boolean {
  return signals.humanCorrection === true
}

async function reconcileCommittedSuccessfulRuns(
  tx: Prisma.TransactionClient,
  tenantId: string,
  agentId: string,
  limit: number,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{
    runId: string; productId: string; productVersion: number; knowledgeVersionCount: number
  }>>`
    SELECT ar.id AS "runId", product.id AS "productId", product.version AS "productVersion",
      (SELECT count(*)::integer FROM knowledge_versions kv
        WHERE kv.tenant_id = ar.tenant_id AND kv.source_agent_run_id = ar.id
      ) AS "knowledgeVersionCount"
    FROM agent_runs ar
    JOIN background_jobs job
      ON job.tenant_id = ar.tenant_id AND job.id = ar.job_id
    JOIN products product
      ON product.tenant_id = ar.tenant_id AND product.id::text = ar.entity_id
    WHERE ar.tenant_id = ${tenantId}::uuid AND ar.agent_id = ${agentId}
      AND ar.status = 'RUNNING'::"AgentRunStatus"
      AND job.status = 'SUCCEEDED'::"JobStatus"
      AND job.generation = ar.job_generation
      AND EXISTS (
        SELECT 1 FROM knowledge_versions kv
        WHERE kv.tenant_id = ar.tenant_id AND kv.source_agent_run_id = ar.id
      )
    ORDER BY job.finished_at, ar.id
    FOR UPDATE OF ar SKIP LOCKED
    LIMIT ${Math.max(1, limit)}
  `
  const now = new Date()
  for (const row of rows) {
    const existingTerminal = await tx.agentRunJournalEntry.findFirst({ where: {
      runId: row.runId, kind: 'RUN_TERMINATED',
    } })
    if (!existingTerminal) {
      await journals.append(tx, {
        id: randomUUID(), tenantId, runId: row.runId, kind: 'RUN_TERMINATED',
        dedupeKey: 'run-terminated', refs: [{
          kind: 'product', id: row.productId, version: row.productVersion,
          contentHash: agentRunContentHash({
            productId: row.productId, productVersion: row.productVersion,
            knowledgeVersionCount: row.knowledgeVersionCount, sourceAgentRunId: row.runId,
          }),
          capturedAt: now.toISOString(),
        }],
        safePayload: { status: 'SUCCEEDED', outcome: 'SUCCESS' }, occurredAt: now,
      })
    }
    await journals.finishRun(tx, {
      runId: row.runId, status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: now,
    })
  }
}

export function recoverableSignalsFrom(value: unknown): Readonly<{
  humanCorrection?: boolean; majorEventRef?: string
}> {
  if (!isRecord(value)) return {}
  const result: Record<string, boolean | string> = {}
  if (typeof value.humanCorrection === 'boolean') result.humanCorrection = value.humanCorrection
  if (typeof value.majorEventRef === 'string' && value.majorEventRef.trim()) {
    result.majorEventRef = value.majorEventRef
  }
  return result
}

export function rotateTenantIds(tenantIds: readonly string[], offset: number): readonly string[] {
  if (tenantIds.length === 0) return []
  const normalized = ((offset % tenantIds.length) + tenantIds.length) % tenantIds.length
  return [...tenantIds.slice(normalized), ...tenantIds.slice(0, normalized)]
}
