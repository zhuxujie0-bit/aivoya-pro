import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import {
  AgentRunStore,
  computeAgentArtifactFingerprint,
  computeAgentInputFingerprint,
  computeAgentRunRequestHash,
} from './agent-run-store.js'

const NOW = '2026-08-12T08:00:00.000Z'
const NOW_OFFSET = '2026-08-12T16:00:00+08:00'
const LATER = '2026-08-12T08:00:01.000Z'
const FINISHED = '2026-08-12T08:05:00.000Z'
const IDEMPOTENCY_KEY = 'run idem 0001'
const TELEMETRY = { durationMs: 12, toolCalls: 1, modelVersion: 'gpt-5-2026-08-01', promptVersion: 'discover-buyers/v3' }

type AgentId = 'xiwei' | 'guanlan' | 'lieying' | 'zhiyin' | 'zhibi' | 'shouheng' | 'feishu' | 'fupan'
type TerminalStatus = 'completed' | 'needs_review' | 'stopped' | 'failed'
type LieyingSkillId = 'lieying/discover-buyers' | 'lieying/verify-company-identity' | 'lieying/enrich-buyer-contacts'
type Grants = [boolean, boolean, boolean, boolean]

interface Env { tenantId: string, actorId: string, requestId: string, backgroundJobId: string }

describe('AgentRunStore PostgreSQL persistence', () => {
  let admin: DatabaseClient
  let workerClient: DatabaseClient
  const store = new AgentRunStore()

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    workerClient = createDatabaseClient(fixture.urls.worker)
  })

  afterAll(async () => {
    await Promise.all([admin.$disconnect(), workerClient.$disconnect()])
  })

  it('persists the four-table graph with a replayable safe input snapshot and reads every field back exactly', async () => {
    const env = await setupEnv('graph')
    const draft = await runDraft(env)
    const evidence = evidenceRef(env.tenantId, 'evidence-graph-1')

    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    const running = await run(env, (tx) => store.getSkillRun(tx, draft.skillRunId))
    expect(running).toMatchObject({ status: 'running', attempt: 1, skillId: 'lieying/discover-buyers' })
    expect(running!.inputFingerprint).toMatch(/^[0-9a-f]{64}$/)

    const result = skillResult(env.tenantId, 'completed', [evidence])
    const finished = await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result,
      completedAt: LATER,
    }))
    expect(finished.replayed).toBe(false)
    expect(finished.primaryArtifactId).toBeTypeOf('string')

    await runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      status: 'completed',
      completedAt: FINISHED,
    }))

    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: draft.agentRunId } })
    expect(runRow).toMatchObject({
      tenantId: env.tenantId,
      actorId: env.actorId,
      agentId: 'lieying',
      contractVersion: 'agent-runtime/1',
      schemaVersion: 'agent-runtime-input/1',
      idempotencyScope: 'agent-run:lieying:agent-runtime/1',
      idempotencyKeyHash: createHash('sha256').update(draft.idempotencyKey).digest('hex'),
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'b'.repeat(64),
      status: 'completed',
      backgroundJobId: draft.backgroundJobId,
      requestId: env.requestId,
      safeError: null,
    })
    expect(runRow.asOf).toEqual(new Date(NOW))
    expect(runRow.receivedAt).toBeInstanceOf(Date)
    expect(runRow.completedAt).toEqual(new Date(FINISHED))
    expect(runRow.safeInputSnapshot).toMatchObject({
      context: { tenantId: env.tenantId, agentId: 'lieying' },
      data: { query: 'industrial bearing', region: 'US' },
    })
    expect(runRow.inputFingerprint).toBe(computeAgentInputFingerprint(runRow.safeInputSnapshot))
    expect(runRow.requestHash).toBe(computeAgentRunRequestHash({
      actorId: env.actorId,
      requestId: env.requestId,
      contractVersion: 'agent-runtime/1',
    }, draft.input))
    const runSnapshot = JSON.stringify(runRow.safeInputSnapshot)
    expect(runSnapshot).not.toContain(draft.idempotencyKey)
    expect(runSnapshot).not.toContain('apiKey')
    expect(runSnapshot).not.toContain('Authorization')

    const skillRow = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: draft.skillRunId } })
    expect(skillRow).toMatchObject({
      tenantId: env.tenantId,
      agentRunId: draft.agentRunId,
      parentSkillRunId: null,
      skillId: 'lieying/discover-buyers',
      skillVersion: '1.0.0',
      status: 'completed',
      attempt: 1,
      primaryArtifactId: finished.primaryArtifactId,
      durationMs: 12,
      toolCalls: 1,
      modelVersion: 'gpt-5-2026-08-01',
      promptVersion: 'discover-buyers/v3',
      nextHandoffs: ['zhiyin/score-buyer-opportunity'],
      safeError: null,
    })
    expect(skillRow.startedAt).toEqual(new Date(NOW))
    expect(skillRow.completedAt).toEqual(new Date(LATER))
    expect(skillRow.safeInputSnapshot).toMatchObject({ data: { query: 'industrial bearing', region: 'US' } })
    expect(skillRow.inputFingerprint).toBe(computeAgentInputFingerprint(skillRow.safeInputSnapshot))
    const skillSnapshot = JSON.stringify(skillRow.safeInputSnapshot)
    expect(skillSnapshot).not.toContain(draft.idempotencyKey)
    expect(skillSnapshot).not.toContain('apiKey')

    const artifactRow = await admin.agentArtifact.findUniqueOrThrow({ where: { id: finished.primaryArtifactId } })
    expect(artifactRow).toMatchObject({
      tenantId: env.tenantId,
      agentRunId: draft.agentRunId,
      agentSkillRunId: draft.skillRunId,
      artifactType: 'skill_result',
      parentArtifactId: null,
      nativeFingerprint: null,
      canonicalJson: result,
    })
    expect(artifactRow.contentFingerprint).toBe(computeAgentArtifactFingerprint(result))

    const evidenceRows = await admin.agentArtifactEvidence.findMany({
      where: { artifactId: finished.primaryArtifactId }, orderBy: { evidenceId: 'asc' },
    })
    expect(evidenceRows).toHaveLength(1)
    expect(evidenceRows[0]).toMatchObject({
      tenantId: env.tenantId,
      artifactId: finished.primaryArtifactId,
      evidenceId: evidence.id,
      referenceKind: 'canonical_external',
      sourceType: 'trade',
      sourceId: 'importyeti:buyer-1',
      claim: 'Acme Importers imported industrial bearings in Q2.',
      confidence: 0.9,
      critical: false,
    })
    expect(evidenceRows[0]!.capturedAt).toEqual(new Date(NOW))

    const reread = await run(env, (tx) => store.getArtifact(tx, finished.primaryArtifactId))
    expect(reread!.canonicalJson).toEqual(result)
    expect(reread!.contentFingerprint).toBe(computeAgentArtifactFingerprint(reread!.canonicalJson))
  })

  it('normalizes asOf to a UTC instant for persistence and hashing without keeping offset text', async () => {
    const env = await setupEnv('asof')
    const zulu = await runDraft(env, { idempotencyKey: 'key zulu', asOf: NOW })
    const offset = await runDraft(env, { idempotencyKey: 'key offset', asOf: NOW_OFFSET })

    await run(env, (tx) => store.createRun(tx, contextOf(env), zulu))
    await run(env, (tx) => store.createRun(tx, contextOf(env), offset))

    const zuluRow = await admin.agentRun.findUniqueOrThrow({ where: { id: zulu.agentRunId } })
    const offsetRow = await admin.agentRun.findUniqueOrThrow({ where: { id: offset.agentRunId } })
    expect(offsetRow.asOf).toEqual(new Date(NOW))
    expect(zuluRow.asOf).toEqual(offsetRow.asOf)
    expect(zuluRow.requestHash).toBe(offsetRow.requestHash)
    expect(zuluRow.inputFingerprint).toBe(offsetRow.inputFingerprint)
  })

  it('replays the same business request with fresh run/request/correlation ids and rejects business changes', async () => {
    const env = await setupEnv('replay')
    const draft = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY })
    const first = await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    expect(first).toEqual({ replayed: false, runId: draft.agentRunId })

    const retryRequestId = randomUUID()
    const retryCorrelationId = randomUUID()
    const retryJobId = await createJob(env.tenantId, env.actorId, retryRequestId, retryCorrelationId)
    const retry = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY })
    retry.agentRunId = randomUUID()
    retry.input.context.agentRunId = retry.agentRunId
    retry.input.context.skillRunId = retry.skillRunId
    retry.backgroundJobId = retryJobId
    retry.correlationId = retryCorrelationId
    const replayed = await run(env, (tx) => store.createRun(
      tx,
      { tenantId: env.tenantId, actorId: env.actorId, requestId: retryRequestId },
      retry,
    ))
    expect(replayed).toEqual({ replayed: true, runId: draft.agentRunId })
    await expect(admin.agentRun.count({ where: { tenantId: env.tenantId } })).resolves.toBe(1)

    const changedData = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY, data: { query: 'pneumatic valve' } })
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), changedData)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    const changedAsOf = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY, asOf: '2026-08-11T08:00:00.000Z' })
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), changedAsOf)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    const changedProfile = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY, productProfileVersion: 'profile/2' })
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), changedProfile)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    const changedEvidence = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY })
    changedEvidence.input.evidenceRefs = [evidenceRef(env.tenantId, 'evidence-other')]
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), changedEvidence)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })

    const otherActor = await createMember(env.tenantId, 'ACTIVE')
    const otherRequestId = randomUUID()
    const otherJob = await createJob(env.tenantId, otherActor, otherRequestId)
    const changedActor = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY })
    changedActor.backgroundJobId = otherJob
    changedActor.input.context.actorId = otherActor
    await expect(run(env, (tx) => store.createRun(
      tx,
      { tenantId: env.tenantId, actorId: otherActor, requestId: otherRequestId },
      changedActor,
    ))).rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    await expect(admin.agentRun.count({ where: { tenantId: env.tenantId } })).resolves.toBe(1)

    const otherAgent = await runDraft(env, { idempotencyKey: IDEMPOTENCY_KEY, agentId: 'guanlan' })
    const separated = await run(env, (tx) => store.createRun(tx, contextOf(env), otherAgent))
    expect(separated).toEqual({ replayed: false, runId: otherAgent.agentRunId })
    await expect(admin.agentRun.count({ where: { tenantId: env.tenantId } })).resolves.toBe(2)
  })

  it('rejects a draft whose top-level ids disagree with its input context ids', async () => {
    const env = await setupEnv('id-consistency')
    const draft = await runDraft(env)
    draft.input.context.agentRunId = randomUUID()
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), draft)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(admin.agentRun.count({ where: { tenantId: env.tenantId } })).resolves.toBe(0)
  })

  it('stores only the idempotency key hash anywhere in the run row and snapshot', async () => {
    const env = await setupEnv('keyhash')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))

    const [jsonRow] = await admin.$queryRaw<Array<{ rowJson: string }>>`
      SELECT row_to_json(agent_runs)::text AS "rowJson" FROM agent_runs WHERE id = ${draft.agentRunId}::uuid
    `
    expect(jsonRow!.rowJson).not.toContain(draft.idempotencyKey)
    expect(jsonRow!.rowJson).toContain(createHash('sha256').update(draft.idempotencyKey).digest('hex'))
  })

  it('rejects inputs carrying url query secrets instead of persisting them', async () => {
    const env = await setupEnv('snapshot-secret')
    const draft = await runDraft(env, {
      data: { sourceUrl: 'https://catalog.example.com/items?api_key=SECRET123&page=2' },
    })
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), draft)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(admin.agentRun.count({ where: { tenantId: env.tenantId } })).resolves.toBe(0)
  })

  it('enforces the 1 MiB safe snapshot boundary on both run and skill inputs', async () => {
    const env = await setupEnv('snapshot-boundary')

    const atLimit = await runDraft(env, { data: { blob: '' } })
    atLimit.input.data = { blob: 'x'.repeat(1_048_576 - JSON.stringify(atLimit.input).length) }
    expect(JSON.stringify(atLimit.input).length).toBe(1_048_576)
    const created = await run(env, (tx) => store.createRun(tx, contextOf(env), atLimit))
    expect(created.replayed).toBe(false)

    const overLimit = await runDraft(env, { data: { blob: '' } })
    overLimit.input.data = { blob: 'x'.repeat(1_048_577 - JSON.stringify(overLimit.input).length) }
    await expect(run(env, (tx) => store.createRun(tx, contextOf(env), overLimit)))
      .rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })

    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(atLimit)))
    const overSkillRunId = randomUUID()
    const overSkillInput = {
      ...atLimit.input,
      context: { ...atLimit.input.context, skillRunId: overSkillRunId },
      data: { blob: `${(atLimit.input.data as { blob: string }).blob}x` },
    }
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      agentRunId: atLimit.agentRunId,
      skillRunId: overSkillRunId,
      skillId: 'lieying/verify-company-identity' as LieyingSkillId,
      skillVersion: '1.0.0',
      attempt: 1,
      input: overSkillInput,
      startedAt: NOW,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('requires a trusted background job binding with matching tenant, actor, request, and correlation', async () => {
    const env = await setupEnv('job')

    await expect(run(env, async (tx) => store.createRun(tx, contextOf(env), {
      ...await runDraft(env), backgroundJobId: randomUUID(),
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })

    const outsider = await setupEnv('job-outsider')
    await expect(run(env, async (tx) => store.createRun(tx, contextOf(env), {
      ...await runDraft(env), backgroundJobId: outsider.backgroundJobId,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })

    const otherActor = await createMember(env.tenantId, 'ACTIVE')
    const otherRequestId = randomUUID()
    const otherJob = await createJob(env.tenantId, otherActor, otherRequestId)
    await expect(run(env, async (tx) => store.createRun(tx, contextOf(env), {
      ...await runDraft(env), backgroundJobId: otherJob,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })

    await expect(run(env, async (tx) => store.createRun(
      tx,
      { tenantId: env.tenantId, actorId: env.actorId, requestId: randomUUID() },
      await runDraft(env),
    ))).rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })

    const correlatedRequestId = randomUUID()
    const correlatedJob = await createJob(env.tenantId, env.actorId, correlatedRequestId, randomUUID())
    await expect(run(env, async (tx) => store.createRun(
      tx,
      { tenantId: env.tenantId, actorId: env.actorId, requestId: correlatedRequestId },
      { ...await runDraft(env), backgroundJobId: correlatedJob, correlationId: randomUUID() },
    ))).rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })

    const valid = await run(env, async (tx) => store.createRun(tx, contextOf(env), await runDraft(env)))
    expect(valid.replayed).toBe(false)
  })

  it('requires an ACTIVE tenant membership for the run actor', async () => {
    const env = await setupEnv('membership')

    const noMembershipActor = await createUser()
    const noMembershipRequest = randomUUID()
    const noMembershipJob = await createJob(env.tenantId, noMembershipActor, noMembershipRequest)
    const noMembershipDraft = await runDraft(env)
    noMembershipDraft.backgroundJobId = noMembershipJob
    noMembershipDraft.input.context.actorId = noMembershipActor
    await expect(run(env, (tx) => store.createRun(
      tx,
      { tenantId: env.tenantId, actorId: noMembershipActor, requestId: noMembershipRequest },
      noMembershipDraft,
    ))).rejects.toMatchObject({ code: 'AGENT_RUN_ACTOR_INACTIVE' })

    const suspendedActor = await createMember(env.tenantId, 'SUSPENDED')
    const suspendedRequest = randomUUID()
    const suspendedJob = await createJob(env.tenantId, suspendedActor, suspendedRequest)
    const suspendedDraft = await runDraft(env)
    suspendedDraft.backgroundJobId = suspendedJob
    suspendedDraft.input.context.actorId = suspendedActor
    await expect(run(env, (tx) => store.createRun(
      tx,
      { tenantId: env.tenantId, actorId: suspendedActor, requestId: suspendedRequest },
      suspendedDraft,
    ))).rejects.toMatchObject({ code: 'AGENT_RUN_ACTOR_INACTIVE' })
  })

  it('enforces trusted provenance through the real app role with isolated single mismatches', async () => {
    const env = await setupEnv('provenance-db')
    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)

    const insertRun = (
      tx: Prisma.TransactionClient,
      overrides: {
        actorId?: string
        backgroundJobId?: string
        requestId?: string
        correlationId?: string | null
      },
    ) => tx.$executeRaw`
      INSERT INTO agent_runs (
        id, tenant_id, actor_id, agent_id, contract_version, schema_version,
        idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
        product_profile_version, product_profile_fingerprint, status, as_of, request_id, correlation_id, background_job_id, received_at
      ) VALUES (
        ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${overrides.actorId ?? env.actorId}::uuid, 'lieying', 'agent-runtime/1', 'agent-runtime-input/1',
        'agent-run:lieying:agent-runtime/1', ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
        'profile/1', ${'4'.repeat(64)}, 'running', ${NOW}::timestamptz,
        ${overrides.requestId ?? env.requestId}, ${overrides.correlationId ?? null}::uuid,
        ${overrides.backgroundJobId ?? env.backgroundJobId}::uuid, ${NOW}::timestamptz
      )
    `
    const viaApp = async (overrides: Parameters<typeof insertRun>[1]) =>
      app.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${env.tenantId}, true)`
        return insertRun(tx, overrides)
      })

    try {
      const stranger = await createUser()
      const strangerRequest = randomUUID()
      const strangerJob = await createJob(env.tenantId, stranger, strangerRequest)
      await expect(viaApp({ actorId: stranger, backgroundJobId: strangerJob, requestId: strangerRequest }))
        .rejects.toThrow(/agent_runs_actor_membership/i)

      const suspended = await createMember(env.tenantId, 'SUSPENDED')
      const suspendedRequest = randomUUID()
      const suspendedJob = await createJob(env.tenantId, suspended, suspendedRequest)
      await expect(viaApp({ actorId: suspended, backgroundJobId: suspendedJob, requestId: suspendedRequest }))
        .rejects.toThrow(/agent_runs_actor_membership/i)

      const outsider = await setupEnv('provenance-db-outsider')
      const foreignJobSameActor = await createJob(outsider.tenantId, env.actorId, env.requestId)
      await expect(viaApp({ backgroundJobId: foreignJobSameActor }))
        .rejects.toThrow(/agent_runs_job_binding|violates foreign key constraint/i)

      const otherActor = await createMember(env.tenantId, 'ACTIVE')
      const actorOnlyJob = await createJob(env.tenantId, otherActor, env.requestId)
      await expect(viaApp({ backgroundJobId: actorOnlyJob }))
        .rejects.toThrow(/agent_runs_job_binding/i)

      const requestOnlyJob = await createJob(env.tenantId, env.actorId, randomUUID())
      await expect(viaApp({ backgroundJobId: requestOnlyJob }))
        .rejects.toThrow(/agent_runs_job_binding/i)

      const correlationRequest = randomUUID()
      const correlationJob = await createJob(env.tenantId, env.actorId, correlationRequest, randomUUID())
      await expect(viaApp({ backgroundJobId: correlationJob, requestId: correlationRequest, correlationId: randomUUID() }))
        .rejects.toThrow(/agent_runs_job_binding/i)

      await expect(viaApp({})).resolves.toBe(1)
    } finally {
      await app.$disconnect()
    }
  })

  it('derives worker provenance only from a claimed running job with matching claim identity', async () => {
    const env = await setupEnv('worker-provenance')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await claimJob(env.tenantId, draft.backgroundJobId, 1, 1)

    const fixture = getPostgres16Fixture()
    const worker = createDatabaseClient(fixture.urls.worker)
    try {
      await worker.$transaction(async (tx) => {
        const derived = await store.jobExecutionContext(tx, {
          jobId: draft.backgroundJobId,
          generation: 1,
          attemptNumber: 1,
        })
        expect(derived).toMatchObject({ tenantId: env.tenantId, actorId: env.actorId, requestId: env.requestId })
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${derived.tenantId}, true)`
        await tx.$queryRaw`SELECT set_config('app.actor_id', ${derived.actorId}, true)`
        await tx.$queryRaw`SELECT set_config('app.request_id', ${derived.requestId}, true)`

        await store.startSkillRun(tx, derived, skillStart(draft))
        const finished = await store.finishSkillRun(tx, derived, {
          agentRunId: draft.agentRunId,
          skillRunId: draft.skillRunId,
          result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-worker-1')]),
          completedAt: LATER,
        })
        expect(finished.replayed).toBe(false)
        await store.appendArtifact(tx, derived, artifactDraft(draft, 'worker-extra'))
      })

      await worker.$transaction(async (tx) => {
        await expect(store.jobExecutionContext(tx, { jobId: randomUUID(), generation: 1, attemptNumber: 1 }))
          .rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
        await expect(store.jobExecutionContext(tx, { jobId: draft.backgroundJobId, generation: 2, attemptNumber: 1 }))
          .rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
        await expect(store.jobExecutionContext(tx, { jobId: draft.backgroundJobId, generation: 1, attemptNumber: 2 }))
          .rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
      })

      const unclaimed = await createJob(env.tenantId, env.actorId, randomUUID())
      const queued = await createJob(env.tenantId, env.actorId, randomUUID())
      await admin.backgroundJob.update({ where: { id: queued }, data: { status: 'QUEUED' } })
      await worker.$transaction(async (tx) => {
        await expect(store.jobExecutionContext(tx, { jobId: unclaimed, generation: 1, attemptNumber: 1 }))
          .rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
        await expect(store.jobExecutionContext(tx, { jobId: queued, generation: 1, attemptNumber: 1 }))
          .rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
      })

      const fakePayload = {
        tenantId: randomUUID(),
        actorId: randomUUID(),
        requestId: randomUUID(),
        correlationId: randomUUID(),
      }
      const rowRequestId = randomUUID()
      const rowCorrelationId = randomUUID()
      const spoofed = await createJob(env.tenantId, env.actorId, rowRequestId, rowCorrelationId, fakePayload)
      await claimJob(env.tenantId, spoofed, 1, 1)
      await worker.$transaction(async (tx) => {
        const derived = await store.jobExecutionContext(tx, { jobId: spoofed, generation: 1, attemptNumber: 1 })
        expect(derived.tenantId).toBe(env.tenantId)
        expect(derived.actorId).toBe(env.actorId)
        expect(derived.requestId).toBe(rowRequestId)
        expect(derived.correlationId).toBe(rowCorrelationId)
        expect(derived.tenantId).not.toBe(fakePayload.tenantId)
        expect(derived.actorId).not.toBe(fakePayload.actorId)
        expect(derived.requestId).not.toBe(fakePayload.requestId)
        expect(derived.correlationId).not.toBe(fakePayload.correlationId)
      })

      const terminalJob = await createJob(env.tenantId, env.actorId, randomUUID())
      await admin.backgroundJob.update({
        where: { id: terminalJob },
        data: { status: 'SUCCEEDED', finishedAt: new Date(FINISHED) },
      })
      await worker.$transaction(async (tx) => {
        await expect(store.jobExecutionContext(tx, { jobId: terminalJob, generation: 1, attemptNumber: 1 }))
          .rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
      })

      await worker.$transaction(async (tx) => {
        const derived = await store.jobExecutionContext(tx, {
          jobId: draft.backgroundJobId,
          generation: 1,
          attemptNumber: 1,
        })
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${derived.tenantId}, true)`
        await tx.$queryRaw`SELECT set_config('app.actor_id', ${derived.actorId}, true)`
        await tx.$queryRaw`SELECT set_config('app.request_id', ${derived.requestId}, true)`
        const foreignSkillRunId = randomUUID()
        await expect(store.startSkillRun(tx, derived, {
          ...skillStart(draft, { skillId: 'lieying/verify-company-identity' }),
          skillRunId: foreignSkillRunId,
          input: {
            ...draft.input,
            context: { ...draft.input.context, tenantId: randomUUID(), skillRunId: foreignSkillRunId },
          },
        })).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
      })
    } finally {
      await worker.$disconnect()
    }
  })

  it('enforces attempt sequencing, uniqueness, and a single running attempt per run/skill', async () => {
    const env = await setupEnv('attempt')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))

    const first = await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    const replay = await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    expect(first).toEqual({ replayed: false, skillRunId: draft.skillRunId })
    expect(replay).toEqual({ replayed: true, skillRunId: draft.skillRunId })

    const conflictingSkillRunId = randomUUID()
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft),
      skillRunId: conflictingSkillRunId,
      input: {
        ...draft.input,
        context: { ...draft.input.context, skillRunId: conflictingSkillRunId },
      },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    const blockedSecondAttemptId = randomUUID()
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft),
      skillRunId: blockedSecondAttemptId,
      attempt: 2,
      input: {
        ...draft.input,
        context: { ...draft.input.context, skillRunId: blockedSecondAttemptId },
      },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_ATTEMPT_CONFLICT' })

    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: {
        ...skillResult(env.tenantId, 'failed', []),
        error: { code: 'PROVIDER_ERROR', message: 'Provider failed.', retryable: true },
      },
      completedAt: LATER,
    }))
    const secondAttemptId = randomUUID()
    const secondAttempt = await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft),
      skillRunId: secondAttemptId,
      attempt: 2,
      input: {
        ...draft.input,
        context: { ...draft.input.context, skillRunId: secondAttemptId },
      },
    }))
    expect(secondAttempt.replayed).toBe(false)

    const fresh = await runDraft(env, { idempotencyKey: 'attempt sequence' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), fresh))
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(fresh),
      attempt: 2,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_ATTEMPT_CONFLICT' })
  })

  it('finishes a skill run atomically with its primary result artifact and evidence in one transaction', async () => {
    const env = await setupEnv('atomic')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))

    const evidence = evidenceRef(env.tenantId, 'evidence-atomic-1')
    const result = skillResult(env.tenantId, 'completed', [evidence])
    const finished = await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result,
      completedAt: LATER,
    }))

    const skillRow = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: draft.skillRunId } })
    expect(skillRow.status).toBe('completed')
    expect(skillRow.primaryArtifactId).toBe(finished.primaryArtifactId)
    const artifactRow = await admin.agentArtifact.findUniqueOrThrow({ where: { id: finished.primaryArtifactId } })
    expect(artifactRow.canonicalJson).toEqual(result)
    await expect(admin.agentArtifactEvidence.count({
      where: { tenantId: env.tenantId, artifactId: finished.primaryArtifactId },
    })).resolves.toBe(1)
  })

  it('rolls back the whole transaction when a terminal write fails at the database stage', async () => {
    const env = await setupEnv('atomic-failure')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))

    const failure = await withWorkerTransaction(contextOf(env), async (tx) => {
      const finished = await store.finishSkillRun(tx, contextOf(env), {
        agentRunId: draft.agentRunId,
        skillRunId: draft.skillRunId,
        result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-rb-1')]),
        completedAt: LATER,
      })
      await tx.$executeRaw`
        INSERT INTO agent_artifact_evidence (
          id, tenant_id, artifact_id, evidence_id, reference_kind, source_type, source_id, claim, captured_at, confidence, critical
        ) VALUES (
          ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${finished.primaryArtifactId}::uuid, 'evidence-illegal',
          'canonical', 'trade', 's', 'c', ${NOW}::timestamptz, 0.5, false
        )
      `
    }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toMatch(/violates check constraint/i)
    expect(failure).not.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })

    const skillRow = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: draft.skillRunId } })
    expect(skillRow.status).toBe('running')
    expect(skillRow.primaryArtifactId).toBeNull()
    await expect(admin.agentArtifact.count({ where: { tenantId: env.tenantId } })).resolves.toBe(0)
    await expect(admin.agentArtifactEvidence.count({ where: { tenantId: env.tenantId } })).resolves.toBe(0)
  })

  it('records a safe result receipt artifact for all four terminal states', async () => {
    const env = await setupEnv('receipts')
    const terminals = [
      { status: 'completed', evidenceCount: 1 },
      { status: 'needs_review', evidenceCount: 1 },
      { status: 'stopped', evidenceCount: 0 },
      { status: 'failed', evidenceCount: 0 },
    ] as const
    for (const terminal of terminals) {
      const draft = await runDraft(env, { idempotencyKey: `receipt ${terminal.status}` })
      await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
      await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
      const evidence = Array.from({ length: terminal.evidenceCount }, (_, i) =>
        evidenceRef(env.tenantId, `evidence-${terminal.status}-${i}`))
      const result = {
        ...skillResult(env.tenantId, terminal.status, evidence),
        ...(terminal.status === 'failed'
          ? { error: { code: 'PROVIDER_ERROR', message: 'failed with token tok_secret_1', retryable: false } }
          : {}),
      }
      const finished = await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
        agentRunId: draft.agentRunId,
        skillRunId: draft.skillRunId,
        result,
        completedAt: LATER,
      }))
      const artifactRow = await admin.agentArtifact.findUniqueOrThrow({ where: { id: finished.primaryArtifactId } })
      expect(artifactRow.canonicalJson).toMatchObject({ status: terminal.status })
      await expect(admin.agentArtifactEvidence.count({
        where: { artifactId: finished.primaryArtifactId },
      })).resolves.toBe(terminal.evidenceCount)
      if (terminal.status === 'failed') {
        expect(JSON.stringify(artifactRow.canonicalJson)).not.toContain('tok_secret_1')
        const skillRow = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: draft.skillRunId } })
        expect(JSON.stringify(skillRow.safeError)).not.toContain('tok_secret_1')
        expect(skillRow.safeError).toMatchObject({ code: 'PROVIDER_ERROR', retryable: false })
      }
    }
  })

  it('persists all five runtime reference kinds without compression', async () => {
    const env = await setupEnv('reference-kinds')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))

    const kinds = ['knowledge_evidence', 'canonical_external', 'legacy_scoped', 'interaction_event', 'human_review'] as const
    const evidence = kinds.map((referenceKind) => ({
      ...evidenceRef(env.tenantId, `evidence-kind-${referenceKind}`),
      referenceKind,
    }))
    const finished = await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(env.tenantId, 'completed', evidence),
      completedAt: LATER,
    }))

    const rows = await admin.agentArtifactEvidence.findMany({
      where: { artifactId: finished.primaryArtifactId },
      orderBy: { evidenceId: 'asc' },
      select: { referenceKind: true },
    })
    expect(rows.map((row) => row.referenceKind).sort()).toEqual([...kinds].sort())
  })

  it('finishes a skill run idempotently, rejects changed results, and makes terminal states irreversible', async () => {
    const env = await setupEnv('skill-terminal')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))

    const finish = {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-terminal-1')]),
      completedAt: LATER,
    }
    const first = await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), finish))
    const replay = await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), finish))
    expect(first.replayed).toBe(false)
    expect(replay).toEqual({ replayed: true, primaryArtifactId: first.primaryArtifactId })

    await expect(runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      ...finish,
      result: { ...finish.result, data: { candidateCount: 2 } },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    await expect(runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      ...finish,
      result: {
        ...finish.result,
        status: 'failed',
        evidenceRefs: [],
        error: { code: 'X', message: 'Late failure.', retryable: false },
      },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
  })

  it('rejects a result whose skill identity disagrees with the persisted skill run', async () => {
    const env = await setupEnv('result-skill-identity')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))

    await expect(runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(
        env.tenantId,
        'completed',
        [evidenceRef(env.tenantId, 'evidence-wrong-skill-id')],
        'lieying/verify-company-identity',
      ),
      completedAt: LATER,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })

    await expect(admin.agentSkillRun.findUniqueOrThrow({ where: { id: draft.skillRunId } }))
      .resolves.toMatchObject({ status: 'running', primaryArtifactId: null })
    await expect(admin.agentArtifact.count({ where: { agentSkillRunId: draft.skillRunId } })).resolves.toBe(0)
  })

  it('rechecks trusted actor and request provenance on every worker mutation boundary', async () => {
    const env = await setupEnv('worker-scope')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    const wrongActor = { ...contextOf(env), actorId: randomUUID() }
    const wrongRequest = { ...contextOf(env), requestId: randomUUID() }

    for (const wrong of [wrongActor, wrongRequest]) {
      await expect(withWorkerTransaction(wrong, (tx) => store.startSkillRun(tx, wrong, skillStart(draft))))
        .rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
      await expect(withWorkerTransaction(wrong, (tx) => store.appendArtifact(
        tx,
        wrong,
        artifactDraft(draft, `wrong-${wrong.requestId}`),
      ))).rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
    }

    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    const finish = {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-worker-scope')]),
      completedAt: LATER,
    }
    for (const wrong of [wrongActor, wrongRequest]) {
      await expect(withWorkerTransaction(wrong, (tx) => store.finishSkillRun(tx, wrong, finish)))
        .rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
    }
    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), finish))

    const runFinish = { agentRunId: draft.agentRunId, status: 'completed', completedAt: FINISHED }
    for (const wrong of [wrongActor, wrongRequest]) {
      await expect(withWorkerTransaction(wrong, (tx) => store.finishRun(tx, wrong, runFinish)))
        .rejects.toMatchObject({ code: 'AGENT_RUN_SCOPE_MISMATCH' })
    }
  })

  it('finishes a run only when the aggregated terminal state matches, with fixed priority', async () => {
    const env = await setupEnv('aggregation')

    const empty = await runDraft(env, { idempotencyKey: 'empty run' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), empty))
    await expect(runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
      agentRunId: empty.agentRunId, status: 'completed', completedAt: FINISHED,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_NOT_FINISHABLE' })

    const running = await runDraft(env, { idempotencyKey: 'running run' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), running))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(running)))
    await expect(runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
      agentRunId: running.agentRunId, status: 'completed', completedAt: FINISHED,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_NOT_FINISHABLE' })

    const combos: Array<{
      key: string
      skills: Array<{ skillId: LieyingSkillId, status: TerminalStatus }>
      expected: TerminalStatus
      expectMismatch: boolean
    }> = [
      {
        key: 'combo completed',
        skills: [{ skillId: 'lieying/discover-buyers', status: 'completed' }],
        expected: 'completed',
        expectMismatch: false,
      },
      {
        key: 'combo needs_review',
        skills: [
          { skillId: 'lieying/discover-buyers', status: 'completed' },
          { skillId: 'lieying/verify-company-identity', status: 'needs_review' },
        ],
        expected: 'needs_review',
        expectMismatch: true,
      },
      {
        key: 'combo stopped',
        skills: [
          { skillId: 'lieying/discover-buyers', status: 'stopped' },
          { skillId: 'lieying/verify-company-identity', status: 'completed' },
        ],
        expected: 'stopped',
        expectMismatch: true,
      },
      {
        key: 'combo failed',
        skills: [
          { skillId: 'lieying/discover-buyers', status: 'needs_review' },
          { skillId: 'lieying/verify-company-identity', status: 'failed' },
        ],
        expected: 'failed',
        expectMismatch: true,
      },
    ]
    for (const combo of combos) {
      const draft = await runDraft(env, { idempotencyKey: combo.key })
      await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
      for (const [skillIndex, skill] of combo.skills.entries()) {
        const skillRunId = randomUUID()
        await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
          ...skillStart(draft, { skillId: skill.skillId }),
          skillRunId,
          input: { ...draft.input, context: { ...draft.input.context, skillRunId } },
        }))
        const result = skill.status === 'failed'
          ? { ...skillResult(env.tenantId, 'failed', [], skill.skillId), error: { code: 'X', message: 'Failed.', retryable: false } }
          : skillResult(
            env.tenantId,
            skill.status,
            skill.status === 'stopped' ? [] : [evidenceRef(env.tenantId, `evidence-${combo.key}-${skillIndex}`)],
            skill.skillId,
          )
        await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
          agentRunId: draft.agentRunId,
          skillRunId,
          result,
          completedAt: LATER,
        }))
      }
      if (combo.expectMismatch) {
        await expect(runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
          agentRunId: draft.agentRunId, status: 'completed', completedAt: FINISHED,
        }))).rejects.toMatchObject({ code: 'AGENT_RUN_AGGREGATION_MISMATCH' })
      }
      await runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
        agentRunId: draft.agentRunId,
        status: combo.expected,
        completedAt: FINISHED,
        ...(combo.expected === 'failed' ? { error: { code: 'X', message: 'Failed.', retryable: false } } : {}),
      }))
      await expect(admin.agentRun.findUniqueOrThrow({
        where: { id: draft.agentRunId }, select: { status: true },
      })).resolves.toEqual({ status: combo.expected })
    }
  })

  it('settles concurrent and duplicate run finishes into exactly one terminal transition', async () => {
    const env = await setupEnv('double-finish')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-double-1')]),
      completedAt: LATER,
    }))

    const finish = { agentRunId: draft.agentRunId, status: 'completed' as TerminalStatus, completedAt: FINISHED }
    const outcomes = await Promise.all([
      runWorker(env, (tx) => store.finishRun(tx, contextOf(env), finish)),
      runWorker(env, (tx) => store.finishRun(tx, contextOf(env), finish)),
    ])
    expect(outcomes.filter((outcome) => !outcome.replayed)).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome.replayed)).toHaveLength(1)
    await expect(admin.agentRun.findUniqueOrThrow({
      where: { id: draft.agentRunId }, select: { status: true },
    })).resolves.toEqual({ status: 'completed' })
  })

  it('scopes parent skill runs to an existing skill in the same tenant and run', async () => {
    const env = await setupEnv('parent-skill')
    const draft = await runDraft(env)
    const other = await runDraft(env, { idempotencyKey: 'other run' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await run(env, (tx) => store.createRun(tx, contextOf(env), other))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(other)))

    const childId = randomUUID()
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft, { skillId: 'lieying/verify-company-identity' }),
      skillRunId: childId,
      parentSkillRunId: draft.skillRunId,
      input: { ...draft.input, context: { ...draft.input.context, skillRunId: childId } },
    }))
    await expect(admin.agentSkillRun.findUniqueOrThrow({
      where: { id: childId }, select: { parentSkillRunId: true },
    })).resolves.toEqual({ parentSkillRunId: draft.skillRunId })

    const selfId = randomUUID()
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft, { skillId: 'lieying/verify-company-identity' }),
      skillRunId: selfId,
      parentSkillRunId: selfId,
      input: { ...draft.input, context: { ...draft.input.context, skillRunId: selfId } },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_PARENT_MISMATCH' })
    const unknownParentChildId = randomUUID()
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft, { skillId: 'lieying/verify-company-identity' }),
      skillRunId: unknownParentChildId,
      parentSkillRunId: randomUUID(),
      input: { ...draft.input, context: { ...draft.input.context, skillRunId: unknownParentChildId } },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_PARENT_MISMATCH' })
    const crossRunChildId = randomUUID()
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft, { skillId: 'lieying/verify-company-identity' }),
      skillRunId: crossRunChildId,
      parentSkillRunId: other.skillRunId,
      input: { ...draft.input, context: { ...draft.input.context, skillRunId: crossRunChildId } },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_PARENT_MISMATCH' })

    const outsider = await setupEnv('parent-skill-outsider')
    const outsiderDraft = await runDraft(outsider)
    await run(outsider, (tx) => store.createRun(tx, contextOf(outsider), outsiderDraft))
    await runWorker(outsider, (tx) => store.startSkillRun(tx, contextOf(outsider), skillStart(outsiderDraft)))
    const crossTenantParentChildId = randomUUID()
    await expect(runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), {
      ...skillStart(draft, { skillId: 'lieying/verify-company-identity' }),
      skillRunId: crossTenantParentChildId,
      parentSkillRunId: outsiderDraft.skillRunId,
      input: { ...draft.input, context: { ...draft.input.context, skillRunId: crossTenantParentChildId } },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_PARENT_MISMATCH' })
  })

  it('allows same-tenant cross-run parent artifacts but rejects self, unknown, and cross-tenant parents', async () => {
    const env = await setupEnv('parent-artifact')
    const draft = await runDraft(env)
    const lineage = await runDraft(env, { idempotencyKey: 'lineage run' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await run(env, (tx) => store.createRun(tx, contextOf(env), lineage))

    const parent = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), artifactDraft(draft, 'profile-v1')))
    const child = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(lineage, 'profile-v2'),
      parentArtifactId: parent.artifactId,
    }))
    await expect(admin.agentArtifact.findUniqueOrThrow({
      where: { id: child.artifactId }, select: { parentArtifactId: true },
    })).resolves.toEqual({ parentArtifactId: parent.artifactId })

    const self = artifactDraft(draft, 'self-parent')
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...self,
      parentArtifactId: self.artifactId,
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_PARENT_MISMATCH' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'unknown-parent'),
      parentArtifactId: randomUUID(),
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_PARENT_MISMATCH' })

    const outsider = await setupEnv('parent-artifact-outsider')
    const outsiderDraft = await runDraft(outsider)
    await run(outsider, (tx) => store.createRun(tx, contextOf(outsider), outsiderDraft))
    const foreign = await runWorker(outsider, (tx) => store.appendArtifact(tx, contextOf(outsider), artifactDraft(outsiderDraft, 'foreign')))
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'cross-tenant-child'),
      parentArtifactId: foreign.artifactId,
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_PARENT_MISMATCH' })
  })

  it('replays an identical artifact and rejects any metadata, fingerprint, or evidence change', async () => {
    const env = await setupEnv('artifact-replay')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    const evidenceA = evidenceRef(env.tenantId, 'evidence-a')
    const evidenceB = evidenceRef(env.tenantId, 'evidence-b')

    const base = {
      ...artifactDraft(draft, 'score'),
      nativeFingerprint: 'e'.repeat(64),
      evidenceRefs: [evidenceA, evidenceB],
    }
    const first = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), base))
    const replay = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base,
      evidenceRefs: [evidenceB, evidenceA],
    }))
    expect(first.replayed).toBe(false)
    expect(replay).toEqual({ replayed: true, artifactId: first.artifactId })
    await expect(admin.agentArtifact.count({ where: { tenantId: env.tenantId } })).resolves.toBe(1)
    await expect(admin.agentArtifactEvidence.count({ where: { tenantId: env.tenantId } })).resolves.toBe(2)

    const stored = await run(env, (tx) => store.getArtifact(tx, first.artifactId))
    expect(stored!.nativeFingerprint).toBe('e'.repeat(64))
    expect(stored!.contentFingerprint).toBe(computeAgentArtifactFingerprint(stored!.canonicalJson))

    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, canonicalJson: { overall: 99 },
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, artifactType: 'other_type',
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, artifactVersion: '2.0.0',
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, schemaVersion: 'agent-artifact/2',
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, status: 'archived',
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, nativeFingerprint: 'f'.repeat(64),
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, skillRunId: draft.skillRunId,
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    const otherParent = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), artifactDraft(draft, 'parent-target')))
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, parentArtifactId: otherParent.artifactId,
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...base, evidenceRefs: [evidenceA, { ...evidenceB, claim: 'A changed claim.' }],
    }))).rejects.toMatchObject({ code: 'AGENT_ARTIFACT_CONFLICT' })

    const sameContent = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'score-copy'),
      nativeFingerprint: '0'.repeat(64),
    }))
    const sameContentRow = await admin.agentArtifact.findUniqueOrThrow({ where: { id: sameContent.artifactId } })
    const baseRow = await admin.agentArtifact.findUniqueOrThrow({ where: { id: first.artifactId } })
    expect(sameContentRow.contentFingerprint).toBe(baseRow.contentFingerprint)
    expect(sameContentRow.nativeFingerprint).not.toBe(baseRow.nativeFingerprint)
  })

  it('keeps content fingerprints stable under key reordering and sensitive to array order', async () => {
    const env = await setupEnv('artifact-fingerprint')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))

    const ordered = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'ordered'),
      canonicalJson: { a: 1, b: { c: 2, d: 3 }, steps: ['first', 'second'] },
    }))
    const reordered = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'reordered'),
      canonicalJson: { steps: ['first', 'second'], b: { d: 3, c: 2 }, a: 1 },
    }))
    const swapped = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'swapped'),
      canonicalJson: { a: 1, b: { c: 2, d: 3 }, steps: ['second', 'first'] },
    }))

    const readOrdered = await run(env, (tx) => store.getArtifact(tx, ordered.artifactId))
    const readReordered = await run(env, (tx) => store.getArtifact(tx, reordered.artifactId))
    const readSwapped = await run(env, (tx) => store.getArtifact(tx, swapped.artifactId))
    expect(readOrdered!.contentFingerprint).toBe(readReordered!.contentFingerprint)
    expect(readOrdered!.contentFingerprint).not.toBe(readSwapped!.contentFingerprint)
  })

  it('applies JSON-safe and size boundaries to artifact canonical JSON', async () => {
    const env = await setupEnv('artifact-boundary')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))

    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'cred'),
      canonicalJson: { headers: { Authorization: 'Bearer secret' } },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'nested-auth'),
      canonicalJson: { batches: [{ headers: { Authorization: 'Bearer secret' } }] },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'nested-cred'),
      canonicalJson: { batches: [{ items: [{ apiKey: 'secret' }] }] },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'prompt'),
      canonicalJson: { nested: [{ prompt: 'You are a sales assistant.' }] },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'url-secret'),
      canonicalJson: { sourceUrl: 'https://catalog.example.com/items?access_token=tok_1' },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'nested-url-secret'),
      canonicalJson: { results: [{ links: ['https://catalog.example.com/items?api_key=SECRET123'] }] },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'payload'),
      canonicalJson: { batches: [{ providerPayload: { rows: [] } }] },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'fn'),
      canonicalJson: { fn: () => 1 },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'infinity'),
      canonicalJson: { n: Number.POSITIVE_INFINITY },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'undef'),
      canonicalJson: { gone: undefined },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'bigint'),
      canonicalJson: { n: BigInt(1) },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'nan'),
      canonicalJson: { n: Number.NaN },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
    const circular: Record<string, unknown> = { a: 1 }
    circular.self = circular
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'circular'),
      canonicalJson: circular,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })

    const ordinary = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'ordinary'),
      canonicalJson: { note: 'security token manufacturers and cookie packaging', count: 2 },
    }))
    expect(ordinary.replayed).toBe(false)

    const blob = 'x'.repeat(1_048_576 - '{"blob":""}'.length)
    const atLimit = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'at-limit'),
      canonicalJson: { blob },
    }))
    expect(atLimit.replayed).toBe(false)
    await expect(runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), {
      ...artifactDraft(draft, 'over-limit'),
      canonicalJson: { blob: `${blob}x` },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_VALIDATION' })
  })

  it('lets PostgreSQL enforce append-only artifacts and evidence', async () => {
    const env = await setupEnv('append-only')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    const artifact = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), artifactDraft(draft, 'score')))

    await expect(admin.agentArtifact.update({
      where: { id: artifact.artifactId }, data: { canonicalJson: { overall: 99 } },
    })).rejects.toThrow('agent_artifacts is append-only')
    await expect(admin.agentArtifact.delete({ where: { id: artifact.artifactId } }))
      .rejects.toThrow('agent_artifacts is append-only')
    await expect(admin.agentArtifactEvidence.deleteMany({ where: { artifactId: artifact.artifactId } }))
      .rejects.toThrow('agent_artifact_evidence is append-only')
    await expect(admin.agentArtifactEvidence.updateMany({
      where: { artifactId: artifact.artifactId }, data: { claim: 'mutated' },
    })).rejects.toThrow('agent_artifact_evidence is append-only')
  })

  it('isolates runs, skills, and artifacts from other tenants at the store boundary', async () => {
    const env = await setupEnv('isolation')
    const outsider = await setupEnv('isolation-outsider')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    const artifact = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), artifactDraft(draft, 'brief')))

    await expect(run(outsider, (tx) => store.getRun(tx, draft.agentRunId))).resolves.toBeNull()
    await expect(run(outsider, (tx) => store.getSkillRun(tx, draft.skillRunId))).resolves.toBeNull()
    await expect(run(outsider, (tx) => store.getArtifact(tx, artifact.artifactId))).resolves.toBeNull()
    const outsiderAttempt = await runDraft(outsider)
    await expect(runWorker(outsider, async (tx) => store.startSkillRun(tx, contextOf(outsider), {
      ...skillStart(outsiderAttempt),
      agentRunId: draft.agentRunId,
      input: {
        ...outsiderAttempt.input,
        context: { ...outsiderAttempt.input.context, agentRunId: draft.agentRunId },
      },
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_NOT_FOUND' })
  })

  it('persists next handoffs without dispatching any work', async () => {
    const env = await setupEnv('handoffs')
    const draft = await runDraft(env)
    const jobCountBefore = await admin.backgroundJob.count({ where: { tenantId: env.tenantId } })
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-handoff-1')]),
      completedAt: LATER,
    }))

    const skillRow = await admin.agentSkillRun.findUniqueOrThrow({
      where: { id: draft.skillRunId }, select: { nextHandoffs: true },
    })
    expect(skillRow.nextHandoffs).toEqual(['zhiyin/score-buyer-opportunity'])
    await expect(admin.backgroundJob.count({ where: { tenantId: env.tenantId } })).resolves.toBe(jobCountBefore)
  })

  it('persists only sanitized errors on both failed runs and failed skill runs', async () => {
    const env = await setupEnv('errors')
    const draft = await runDraft(env)
    const secretError = {
      code: 'PROVIDER_ERROR',
      message: 'GET https://api.provider.example/search?api_key=SECRET123 failed with Authorization: Bearer tok_abc123',
      retryable: true,
    }
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: {
        status: 'failed' as TerminalStatus,
        skillId: 'lieying/discover-buyers',
        data: {},
        evidenceRefs: [],
        telemetry: TELEMETRY,
        nextHandoffs: [],
        error: secretError,
      },
      completedAt: LATER,
    }))
    await runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      status: 'failed',
      completedAt: FINISHED,
      error: secretError,
    }))

    const skillRow = await admin.agentSkillRun.findUniqueOrThrow({
      where: { id: draft.skillRunId }, select: { safeError: true },
    })
    const runRow = await admin.agentRun.findUniqueOrThrow({
      where: { id: draft.agentRunId }, select: { safeError: true },
    })
    for (const stored of [skillRow.safeError, runRow.safeError]) {
      const serialized = JSON.stringify(stored)
      expect(serialized).not.toContain('SECRET123')
      expect(serialized).not.toContain('tok_abc123')
      expect(serialized).not.toContain('?api_key')
      expect(stored).toMatchObject({ code: 'PROVIDER_ERROR', retryable: true })
    }
  })

  it('fixes allowlists, statuses, reference kinds, attempts, and transitions at the database level', async () => {
    const env = await setupEnv('db-enforcement')
    const draft = await runDraft(env)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-db-1')]),
      completedAt: LATER,
    }))
    await runWorker(env, (tx) => store.finishRun(tx, contextOf(env), {
      agentRunId: draft.agentRunId, status: 'completed', completedAt: FINISHED,
    }))

    const runningDraft = await runDraft(env, { idempotencyKey: 'db enforcement running' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), runningDraft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(runningDraft)))

    const emptyDraft = await runDraft(env, { idempotencyKey: 'db enforcement empty' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), emptyDraft))

    const terminalSkillDraft = await runDraft(env, { idempotencyKey: 'db enforcement terminal skill' })
    await run(env, (tx) => store.createRun(tx, contextOf(env), terminalSkillDraft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(terminalSkillDraft)))
    await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
      agentRunId: terminalSkillDraft.agentRunId,
      skillRunId: terminalSkillDraft.skillRunId,
      result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-db-2')]),
      completedAt: LATER,
    }))

    const insertRun = async (agentId: string, status: string) => {
      const requestId = randomUUID()
      const backgroundJobId = await createJob(env.tenantId, env.actorId, requestId)
      return admin.$executeRaw`
        INSERT INTO agent_runs (
          id, tenant_id, actor_id, agent_id, contract_version, schema_version,
          idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
          product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id, received_at
        ) VALUES (
          ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${env.actorId}::uuid, ${agentId}, 'agent-runtime/1', 'agent-runtime-input/1',
          ${`agent-run:${agentId}:agent-runtime/1`}, ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
          'profile/1', ${'4'.repeat(64)}, ${status}, ${NOW}::timestamptz,
          ${requestId}, ${backgroundJobId}::uuid, ${NOW}::timestamptz
        )
      `
    }
    await expect(insertRun('nova', 'running')).rejects.toThrow(/agent_runs_agent_id_check/i)
    await expect(insertRun('lieying', 'queued')).rejects.toThrow(/agent_runs_insert_running_only/i)

    const insertSkill = (options: { skillId: string, attempt: number, runId?: string, status?: string }) => admin.$executeRaw`
      INSERT INTO agent_skill_runs (
        id, tenant_id, agent_run_id, skill_id, skill_version, input_fingerprint, safe_input_snapshot,
        attempt, status, next_handoffs, started_at
      ) VALUES (
        ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${options.runId ?? emptyDraft.agentRunId}::uuid, ${options.skillId}, '1.0.0',
        ${'8'.repeat(64)}, '{}'::jsonb, ${options.attempt}, ${options.status ?? 'running'}, '[]'::jsonb, ${NOW}::timestamptz
      )
    `
    await expect(insertSkill({ skillId: 'lieying/teleport', attempt: 1 })).rejects.toThrow(/agent_skill_runs_skill_id_check/i)
    await expect(insertSkill({ skillId: 'zhiyin/score-buyer-opportunity', attempt: 1 })).rejects.toThrow(/agent_skill_runs_agent_ownership/i)
    await expect(insertSkill({ skillId: 'lieying/discover-buyers', attempt: 0 }))
      .rejects.toThrow(/agent_skill_runs_attempt_sequence|agent_skill_runs_attempt_check/i)
    await expect(insertSkill({ skillId: 'lieying/discover-buyers', attempt: 1, runId: terminalSkillDraft.agentRunId }))
      .rejects.toThrow(/agent_skill_runs_attempt_sequence|duplicate key|unique/i)
    await expect(insertSkill({ skillId: 'lieying/discover-buyers', attempt: 2, runId: runningDraft.agentRunId }))
      .rejects.toThrow(/running attempt|duplicate key/i)

    await expect(admin.$executeRaw`
      INSERT INTO agent_artifact_evidence (
        id, tenant_id, artifact_id, evidence_id, reference_kind, source_type, source_id, claim, captured_at, confidence, critical
      )
      SELECT ${randomUUID()}::uuid, ${env.tenantId}::uuid, id, 'evidence-x', 'canonical', 'trade', 's', 'c', ${NOW}::timestamptz, 0.5, false
      FROM agent_artifacts WHERE tenant_id = ${env.tenantId}::uuid LIMIT 1
    `).rejects.toThrow(/agent_artifact_evidence_reference_kind_check/i)

    await expect(admin.$executeRaw`
      UPDATE agent_skill_runs SET status = 'running' WHERE id = ${draft.skillRunId}::uuid
    `).rejects.toThrow(/agent_skill_runs_terminal_immutable/i)
    await expect(admin.$executeRaw`
      UPDATE agent_skill_runs SET status = 'stopped' WHERE id = ${draft.skillRunId}::uuid
    `).rejects.toThrow(/agent_skill_runs_terminal_immutable/i)
    await expect(admin.$executeRaw`
      UPDATE agent_runs SET status = 'running' WHERE id = ${draft.agentRunId}::uuid
    `).rejects.toThrow(/agent_runs_terminal_immutable/i)
    await expect(admin.$executeRaw`
      UPDATE agent_runs SET status = 'stopped' WHERE id = ${draft.agentRunId}::uuid
    `).rejects.toThrow(/agent_runs_terminal_immutable/i)
  })

  it('enforces tenant-leading composite foreign keys directly in PostgreSQL', async () => {
    const env = await setupEnv('fk')
    const outsider = await setupEnv('fk-outsider')
    const draft = await runDraft(env)
    const outsiderDraft = await runDraft(outsider)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await run(outsider, (tx) => store.createRun(tx, contextOf(outsider), outsiderDraft))
    const artifact = await runWorker(env, (tx) => store.appendArtifact(tx, contextOf(env), artifactDraft(draft, 'fk-parent')))

    await expect(admin.$executeRaw`
      INSERT INTO agent_runs (
        id, tenant_id, actor_id, agent_id, contract_version, schema_version,
        idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
        product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id, received_at
      ) VALUES (
        ${randomUUID()}::uuid, ${outsider.tenantId}::uuid, ${outsider.actorId}::uuid, 'lieying', 'agent-runtime/1', 'agent-runtime-input/1',
        'agent-run:lieying:agent-runtime/1', ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
        'profile/1', ${'4'.repeat(64)}, 'running', ${NOW}::timestamptz,
        ${randomUUID()}, ${env.backgroundJobId}::uuid, ${NOW}::timestamptz
      )
    `).rejects.toThrow(/agent_runs_job_binding|violates foreign key constraint/i)
    await expect(admin.$executeRaw`
      INSERT INTO agent_skill_runs (
        id, tenant_id, agent_run_id, skill_id, skill_version, input_fingerprint, safe_input_snapshot,
        attempt, status, next_handoffs, started_at
      ) VALUES (
        ${randomUUID()}::uuid, ${outsider.tenantId}::uuid, ${draft.agentRunId}::uuid, 'lieying/discover-buyers', '1.0.0',
        ${'8'.repeat(64)}, '{}'::jsonb, 1, 'running', '[]'::jsonb, ${NOW}::timestamptz
      )
    `).rejects.toThrow(/agent_skill_runs_run_already_terminal|violates foreign key constraint/i)
    await expect(admin.$executeRaw`
      INSERT INTO agent_artifacts (
        id, tenant_id, agent_run_id, artifact_key, artifact_type, artifact_version, schema_version,
        content_fingerprint, status, canonical_json, parent_artifact_id, created_at
      ) VALUES (
        ${randomUUID()}::uuid, ${outsider.tenantId}::uuid, ${outsiderDraft.agentRunId}::uuid, 'k', 't', '1.0.0', 'agent-artifact/1',
        ${'9'.repeat(64)}, 'final', '{}'::jsonb, ${artifact.artifactId}::uuid, ${NOW}::timestamptz
      )
    `).rejects.toThrow(/violates foreign key constraint/i)
    await expect(admin.$executeRaw`
      INSERT INTO agent_artifact_evidence (
        id, tenant_id, artifact_id, evidence_id, reference_kind, source_type, source_id, claim, captured_at, confidence, critical
      ) VALUES (
        ${randomUUID()}::uuid, ${outsider.tenantId}::uuid, ${artifact.artifactId}::uuid, 'evidence-x',
        'canonical_external', 'trade', 's', 'c', ${NOW}::timestamptz, 0.5, false
      )
    `).rejects.toThrow(/violates foreign key constraint/i)

    const selfId = randomUUID()
    await expect(admin.$executeRaw`
      INSERT INTO agent_artifacts (
        id, tenant_id, agent_run_id, artifact_key, artifact_type, artifact_version, schema_version,
        content_fingerprint, status, canonical_json, parent_artifact_id, created_at
      ) VALUES (
        ${selfId}::uuid, ${env.tenantId}::uuid, ${draft.agentRunId}::uuid, 'self', 't', '1.0.0', 'agent-artifact/1',
        ${'9'.repeat(64)}, 'final', '{}'::jsonb, ${selfId}::uuid, ${NOW}::timestamptz
      )
    `).rejects.toThrow(/agent_artifacts_no_self_parent/i)
    await expect(admin.$executeRaw`
      INSERT INTO agent_artifacts (
        id, tenant_id, agent_run_id, artifact_key, artifact_type, artifact_version, schema_version,
        content_fingerprint, status, canonical_json, parent_artifact_id, created_at
      ) VALUES (
        ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${draft.agentRunId}::uuid, 'orphan', 't', '1.0.0', 'agent-artifact/1',
        ${'9'.repeat(64)}, 'final', '{}'::jsonb, ${randomUUID()}::uuid, ${NOW}::timestamptz
      )
    `).rejects.toThrow(/violates foreign key constraint/i)
  })

  it('enforces row-level security with forced policies, non-bypass roles, and no PUBLIC grants', async () => {
    const envA = await setupEnv('rls-a')
    const envB = await setupEnv('rls-b')
    for (const env of [envA, envB]) {
      const draft = await runDraft(env)
      await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
      await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
      await runWorker(env, (tx) => store.finishSkillRun(tx, contextOf(env), {
        agentRunId: draft.agentRunId,
        skillRunId: draft.skillRunId,
        result: skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, `evidence-rls-${env.tenantId.slice(0, 8)}`)]),
        completedAt: LATER,
      }))
    }

    const security = await admin.$queryRaw<Array<{ relname: string, relrowsecurity: boolean, relforcerowsecurity: boolean }>>`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname = ANY(ARRAY['agent_runs', 'agent_skill_runs', 'agent_artifacts', 'agent_artifact_evidence'])
      ORDER BY relname
    `
    expect(security).toEqual([
      { relname: 'agent_artifact_evidence', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'agent_artifacts', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'agent_runs', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'agent_skill_runs', relrowsecurity: true, relforcerowsecurity: true },
    ])

    const roles = await admin.$queryRaw<Array<{ rolname: string, rolbypassrls: boolean }>>`
      SELECT rolname, rolbypassrls
      FROM pg_roles
      WHERE rolname = ANY(ARRAY['aivoya_app', 'aivoya_worker'])
      ORDER BY rolname
    `
    expect(roles).toEqual([
      { rolname: 'aivoya_app', rolbypassrls: false },
      { rolname: 'aivoya_worker', rolbypassrls: false },
    ])

    const publicGrants = await admin.$queryRaw<Array<{ relname: string }>>`
      SELECT c.relname
      FROM pg_class AS c,
      LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS acl_grant
      WHERE c.relname = ANY(ARRAY['agent_runs', 'agent_skill_runs', 'agent_artifacts', 'agent_artifact_evidence'])
        AND acl_grant.grantee = 0
    `
    expect(publicGrants).toEqual([])

    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    const tables = ['agent_runs', 'agent_skill_runs', 'agent_artifacts', 'agent_artifact_evidence'] as const
    try {
      for (const [client, role] of [[app, 'app'], [worker, 'worker']] as const) {
        await client.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', ${envA.tenantId}, true)`
          for (const table of tables) {
            const own = await tx.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT id FROM ${table} WHERE tenant_id = $1::uuid`,
              envA.tenantId,
            )
            expect(own.length, `${role} must see own ${table} rows`).toBeGreaterThan(0)
            const foreign = await tx.$queryRawUnsafe<Array<{ id: string }>>(
              `SELECT id FROM ${table} WHERE tenant_id = $1::uuid`,
              envB.tenantId,
            )
            expect(foreign, `${role} must not see foreign ${table} rows`).toHaveLength(0)
          }
        })
      }
      await app.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${envA.tenantId}, true)`
        await expect(tx.$executeRaw`
          INSERT INTO agent_runs (
            id, tenant_id, actor_id, agent_id, contract_version, schema_version,
            idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
            product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id, received_at
          ) VALUES (
            ${randomUUID()}::uuid, ${envB.tenantId}::uuid, ${envB.actorId}::uuid, 'lieying', 'agent-runtime/1', 'agent-runtime-input/1',
            'agent-run:lieying:agent-runtime/1', ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
            'profile/1', ${'4'.repeat(64)}, 'running', ${NOW}::timestamptz,
            ${envB.requestId}, ${envB.backgroundJobId}::uuid, ${NOW}::timestamptz
          )
        `).rejects.toThrow(/row-level security/i)
      })
      await worker.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${envA.tenantId}, true)`
        const updated = await tx.$executeRaw`
          UPDATE agent_runs SET status = 'failed' WHERE tenant_id = ${envB.tenantId}::uuid
        `
        expect(updated).toBe(0)
      })
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  it('grants app and worker the ERD role matrix and proves it with real allow and deny SQL', async () => {
    const env = await setupEnv('grants')
    const envB = await setupEnv('grants-b')
    const draft = await runDraft(env)
    const draftB = await runDraft(envB)
    await run(env, (tx) => store.createRun(tx, contextOf(env), draft))
    await runWorker(env, (tx) => store.startSkillRun(tx, contextOf(env), skillStart(draft)))
    await run(envB, (tx) => store.createRun(tx, contextOf(envB), draftB))

    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    // worker UPDATE on runs/skill runs is column-scoped ("controlled update"),
    // so has_table_privilege(UPDATE) is false for them by design; the exact
    // granted columns are asserted separately below.
    const matrix: Array<{ table: string, app: Grants, worker: Grants }> = [
      { table: 'agent_runs', app: [true, true, false, false], worker: [true, false, false, false] },
      { table: 'agent_skill_runs', app: [true, false, false, false], worker: [true, true, false, false] },
      { table: 'agent_artifacts', app: [true, false, false, false], worker: [true, true, false, false] },
      { table: 'agent_artifact_evidence', app: [true, false, false, false], worker: [true, true, false, false] },
    ]
    const workerUpdateColumns: Array<{ table: string, columns: string[] }> = [
      { table: 'agent_runs', columns: ['status', 'completed_at', 'safe_error'] },
      {
        table: 'agent_skill_runs',
        columns: ['status', 'primary_artifact_id', 'duration_ms', 'tool_calls', 'model_version', 'prompt_version', 'next_handoffs', 'safe_error', 'completed_at'],
      },
    ]
    try {
      for (const { table, app: appExpected, worker: workerExpected } of matrix) {
        for (const [client, expected] of [[app, appExpected], [worker, workerExpected]] as const) {
          const [privileges] = await client.$queryRaw<Array<{
            canSelect: boolean, canInsert: boolean, canUpdate: boolean, canDelete: boolean
          }>>`
            SELECT
              has_table_privilege(current_user, ${table}, 'SELECT') AS "canSelect",
              has_table_privilege(current_user, ${table}, 'INSERT') AS "canInsert",
              has_table_privilege(current_user, ${table}, 'UPDATE') AS "canUpdate",
              has_table_privilege(current_user, ${table}, 'DELETE') AS "canDelete"
          `
          expect(privileges).toEqual({
            canSelect: expected[0], canInsert: expected[1], canUpdate: expected[2], canDelete: expected[3],
          })
        }
      }
      for (const { table, columns } of workerUpdateColumns) {
        for (const column of columns) {
          const [granted] = await worker.$queryRaw<Array<{ canUpdate: boolean }>>`
            SELECT has_column_privilege(current_user, ${table}, ${column}, 'UPDATE') AS "canUpdate"
          `
          expect(granted, `worker must update ${table}.${column}`).toEqual({ canUpdate: true })
        }
      }

      const appJobRequest = randomUUID()
      const appJob = await createJob(env.tenantId, env.actorId, appJobRequest)
      // Each expected-failure statement runs in its own transaction: the first
      // permission error aborts its transaction (25P02), so deny probes cannot
      // share one transaction block.
      const viaAppTx = <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) =>
        app.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', ${env.tenantId}, true)`
          return callback(tx)
        })
      const viaWorkerTx = <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) =>
        worker.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', ${env.tenantId}, true)`
          return callback(tx)
        })
      await viaAppTx((tx) => tx.$executeRaw`
          INSERT INTO agent_runs (
            id, tenant_id, actor_id, agent_id, contract_version, schema_version,
            idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
            product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id, received_at
          ) VALUES (
            ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${env.actorId}::uuid, 'lieying', 'agent-runtime/1', 'agent-runtime-input/1',
            'agent-run:lieying:agent-runtime/1', ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
            'profile/1', ${'4'.repeat(64)}, 'running', ${NOW}::timestamptz,
            ${appJobRequest}, ${appJob}::uuid, ${NOW}::timestamptz
          )
        `)
      await expect(viaAppTx((tx) => tx.$executeRaw`
          UPDATE agent_runs SET status = 'failed' WHERE id = ${draft.agentRunId}::uuid
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaAppTx((tx) => tx.$executeRaw`
          INSERT INTO agent_skill_runs (
            id, tenant_id, agent_run_id, skill_id, skill_version, input_fingerprint, safe_input_snapshot,
            attempt, status, next_handoffs, started_at
          ) VALUES (
            ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${draft.agentRunId}::uuid, 'lieying/verify-company-identity', '1.0.0',
            ${'8'.repeat(64)}, '{}'::jsonb, 1, 'running', '[]'::jsonb, ${NOW}::timestamptz
          )
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaAppTx((tx) => tx.$executeRaw`
          INSERT INTO agent_artifacts (
            id, tenant_id, agent_run_id, artifact_key, artifact_type, artifact_version, schema_version,
            content_fingerprint, status, canonical_json, created_at
          ) VALUES (
            ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${draft.agentRunId}::uuid, 'k', 't', '1.0.0', 'agent-artifact/1',
            ${'9'.repeat(64)}, 'final', '{}'::jsonb, ${NOW}::timestamptz
          )
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaAppTx((tx) => tx.$executeRaw`
          INSERT INTO agent_artifact_evidence (
            id, tenant_id, artifact_id, evidence_id, reference_kind, source_type, source_id, claim, captured_at, confidence, critical
          ) VALUES (
            ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${randomUUID()}::uuid, 'evidence-deny',
            'canonical_external', 'trade', 's', 'c', ${NOW}::timestamptz, 0.5, false
          )
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaAppTx((tx) => tx.$executeRaw`
          UPDATE agent_artifacts SET status = 'archived' WHERE tenant_id = ${env.tenantId}::uuid
        `)).rejects.toThrow(/permission denied|append-only/i)
      await expect(viaAppTx((tx) => tx.$executeRaw`
          DELETE FROM agent_runs WHERE id = ${draft.agentRunId}::uuid
        `)).rejects.toThrow(/permission denied/i)

      await expect(app.$executeRaw`
        INSERT INTO agent_runs (
          id, tenant_id, actor_id, agent_id, contract_version, schema_version,
          idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
          product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id, received_at
        ) VALUES (
          ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${env.actorId}::uuid, 'lieying', 'agent-runtime/1', 'agent-runtime-input/1',
          'agent-run:lieying:agent-runtime/1', ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
          'profile/1', ${'4'.repeat(64)}, 'running', ${NOW}::timestamptz,
          ${env.requestId}, ${env.backgroundJobId}::uuid, ${NOW}::timestamptz
        )
      `).rejects.toThrow(/row-level security/i)

      const legalEnvelope = JSON.stringify(skillResult(env.tenantId, 'completed', [evidenceRef(env.tenantId, 'evidence-grants-1')]))
      await expect(viaWorkerTx((tx) => tx.$executeRaw`
          INSERT INTO agent_runs (
            id, tenant_id, actor_id, agent_id, contract_version, schema_version,
            idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
            product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id, received_at
          ) VALUES (
            ${randomUUID()}::uuid, ${env.tenantId}::uuid, ${env.actorId}::uuid, 'lieying', 'agent-runtime/1', 'agent-runtime-input/1',
            'agent-run:lieying:agent-runtime/1', ${'1'.repeat(64)}, ${'2'.repeat(64)}, ${'3'.repeat(64)}, '{}'::jsonb,
            'profile/1', ${'4'.repeat(64)}, 'running', ${NOW}::timestamptz,
            ${randomUUID()}, ${env.backgroundJobId}::uuid, ${NOW}::timestamptz
          )
        `)).rejects.toThrow(/permission denied/i)

      const artifactId = randomUUID()
      const evidenceRowId = randomUUID()
      await viaWorkerTx(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO agent_artifacts (
            id, tenant_id, agent_run_id, agent_skill_run_id, artifact_key, artifact_type, artifact_version, schema_version,
            content_fingerprint, status, canonical_json, created_at
          ) VALUES (
            ${artifactId}::uuid, ${env.tenantId}::uuid, ${draft.agentRunId}::uuid, ${draft.skillRunId}::uuid,
            'primary-result', 'skill_result', '1.0.0', 'agent-artifact/1',
            ${computeAgentArtifactFingerprint(JSON.parse(legalEnvelope))}, 'final', ${legalEnvelope}::jsonb, ${NOW}::timestamptz
          )
        `
        await tx.$executeRaw`
          INSERT INTO agent_artifact_evidence (
            id, tenant_id, artifact_id, evidence_id, reference_kind, source_type, source_id, claim, captured_at, confidence, critical
          ) VALUES (
            ${evidenceRowId}::uuid, ${env.tenantId}::uuid, ${artifactId}::uuid, 'evidence-grants-1',
            'canonical_external', 'trade', 'importyeti:buyer-1', 'Acme Importers imported industrial bearings in Q2.',
            ${NOW}::timestamptz, 0.9, false
          )
        `
        await tx.$executeRaw`
          UPDATE agent_skill_runs
          SET status = 'completed', primary_artifact_id = ${artifactId}::uuid, completed_at = ${LATER}::timestamptz,
              duration_ms = 12, tool_calls = 1, model_version = 'gpt-5-2026-08-01', prompt_version = 'discover-buyers/v3'
          WHERE id = ${draft.skillRunId}::uuid
        `
        await tx.$executeRaw`
          UPDATE agent_runs SET status = 'completed', completed_at = ${FINISHED}::timestamptz
          WHERE id = ${draft.agentRunId}::uuid
        `
      })

      await expect(viaWorkerTx((tx) => tx.$executeRaw`
          UPDATE agent_skill_runs SET skill_version = '9.9.9' WHERE id = ${draft.skillRunId}::uuid
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaWorkerTx((tx) => tx.$executeRaw`
          UPDATE agent_runs SET request_hash = ${'0'.repeat(64)} WHERE id = ${draft.agentRunId}::uuid
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaWorkerTx((tx) => tx.$executeRaw`
          UPDATE agent_artifacts SET status = 'archived' WHERE id = ${artifactId}::uuid
        `)).rejects.toThrow(/permission denied|append-only/i)
      await expect(viaWorkerTx((tx) => tx.$executeRaw`
          DELETE FROM agent_artifact_evidence WHERE id = ${evidenceRowId}::uuid
        `)).rejects.toThrow(/permission denied/i)
      await expect(viaWorkerTx((tx) => tx.$executeRaw`
          DELETE FROM agent_skill_runs WHERE id = ${draft.skillRunId}::uuid
        `)).rejects.toThrow(/permission denied/i)

      await worker.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${env.tenantId}, true)`
        const foreign = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM agent_skill_runs WHERE tenant_id = ${envB.tenantId}::uuid
        `
        expect(foreign).toHaveLength(0)
        const updated = await tx.$executeRaw`
          UPDATE agent_skill_runs SET status = 'failed' WHERE tenant_id = ${envB.tenantId}::uuid
        `
        expect(updated).toBe(0)
        await expect(tx.$executeRaw`
          INSERT INTO agent_artifacts (
            id, tenant_id, agent_run_id, artifact_key, artifact_type, artifact_version, schema_version,
            content_fingerprint, status, canonical_json, created_at
          ) VALUES (
            ${randomUUID()}::uuid, ${envB.tenantId}::uuid, ${draftB.agentRunId}::uuid, 'k', 't', '1.0.0', 'agent-artifact/1',
            ${'9'.repeat(64)}, 'final', '{}'::jsonb, ${NOW}::timestamptz
          )
        `).rejects.toThrow(/row-level security/i)
      })
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  let creatorId: string | undefined

  async function setupEnv(suffix: string): Promise<Env> {
    creatorId ??= await createUser()
    const tenantId = (await admin.tenant.create({ data: {
      slug: `agent-run-${suffix}-${randomUUID().slice(0, 8)}`, name: `Agent run ${suffix}`, createdById: creatorId,
    } })).id
    const actorId = await createMember(tenantId, 'ACTIVE')
    const requestId = randomUUID()
    const backgroundJobId = await createJob(tenantId, actorId, requestId)
    return { tenantId, actorId, requestId, backgroundJobId }
  }

  async function createUser(): Promise<string> {
    return (await admin.user.create({ data: {
      emailNormalized: `agent-run-${randomUUID()}@aivoya.local`, displayName: 'Agent run actor',
    } })).id
  }

  async function createMember(tenantId: string, status: 'ACTIVE' | 'SUSPENDED'): Promise<string> {
    const userId = await createUser()
    await admin.membership.create({ data: { tenantId, userId, status } })
    return userId
  }

  async function createJob(
    tenantId: string,
    actorId: string,
    requestId: string,
    correlationId?: string,
    input: Record<string, unknown> = {},
  ): Promise<string> {
    return (await admin.backgroundJob.create({ data: {
      tenantId,
      type: 'agent.run.v1',
      businessKey: `agent-run:${randomUUID()}`,
      requestedById: actorId,
      requestId,
      ...(correlationId ? { correlationId } : {}),
      input,
    } })).id
  }

  async function claimJob(tenantId: string, jobId: string, generation: number, attemptNumber: number): Promise<void> {
    await admin.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', generation, attemptCount: attemptNumber, startedAt: new Date(NOW) },
    })
    await admin.jobAttempt.create({ data: {
      tenantId,
      backgroundJobId: jobId,
      generation,
      attemptNumber,
      workerId: 'worker-agent-runtime-test',
      startedAt: new Date(NOW),
    } })
  }

  async function runDraft(
    env: Env,
    options: {
      idempotencyKey?: string
      agentId?: AgentId
      asOf?: string
      data?: Record<string, unknown>
      productProfileVersion?: string
    } = {},
  ) {
    const agentRunId = randomUUID()
    const skillRunId = randomUUID()
    const agentId = options.agentId ?? 'lieying'
    const idempotencyKey = options.idempotencyKey ?? `key ${randomUUID()}`
    // Every distinct agent run needs its own trusted background job binding
    // (agent_runs_background_job_unique); the job shares the env request provenance.
    const backgroundJobId = await createJob(env.tenantId, env.actorId, env.requestId)
    return {
      agentRunId,
      skillRunId,
      agentId,
      contractVersion: 'agent-runtime/1',
      schemaVersion: 'agent-runtime-input/1',
      idempotencyKey,
      backgroundJobId,
      correlationId: undefined as string | undefined,
      input: {
        context: {
          tenantId: env.tenantId,
          actorId: env.actorId,
          agentId,
          agentRunId,
          skillRunId,
          productProfileVersion: options.productProfileVersion ?? 'profile/1',
          productProfileFingerprint: 'b'.repeat(64),
          idempotencyKey,
          asOf: options.asOf ?? NOW,
        },
        data: options.data ?? { query: 'industrial bearing', region: 'US' },
        evidenceRefs: [evidenceRef(env.tenantId, 'evidence-default')],
      },
    }
  }

  function skillStart(draft: Awaited<ReturnType<typeof runDraft>>, options: { skillId?: LieyingSkillId } = {}) {
    return {
      agentRunId: draft.agentRunId,
      skillRunId: draft.skillRunId,
      skillId: options.skillId ?? 'lieying/discover-buyers',
      skillVersion: '1.0.0',
      attempt: 1,
      input: draft.input,
      startedAt: NOW,
    }
  }
  function artifactDraft(draft: Awaited<ReturnType<typeof runDraft>>, artifactKey: string) {
    return {
      artifactId: randomUUID(),
      agentRunId: draft.agentRunId,
      skillRunId: null,
      artifactKey,
      artifactType: 'score_snapshot',
      artifactVersion: '1.0.0',
      schemaVersion: 'agent-artifact/1',
      status: 'final',
      canonicalJson: { overall: 88 },
      evidenceRefs: [evidenceRef(draft.input.context.tenantId, `evidence-${artifactKey}`)],
    }
  }

  function contextOf(env: Env): TenantTransactionContext {
    return { tenantId: env.tenantId, actorId: env.actorId, requestId: env.requestId }
  }

  function run<T>(env: Env, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return withTenantTransaction(contextOf(env), callback)
  }

  // The frozen grant matrix gives worker-only writes on skill runs, artifacts,
  // evidence, and run terminal updates, so worker-flow store calls must run on
  // a real aivoya_worker connection; app-only calls (createRun, reads) keep the
  // default app-role client above.
  async function withWorkerTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return workerClient.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }

  function runWorker<T>(env: Env, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return withWorkerTransaction(contextOf(env), callback)
  }
})

function evidenceRef(tenantId: string, id: string) {
  return {
    id,
    tenantId,
    referenceKind: 'canonical_external',
    sourceType: 'trade',
    sourceId: 'importyeti:buyer-1',
    claim: 'Acme Importers imported industrial bearings in Q2.',
    capturedAt: NOW,
    confidence: 0.9,
  }
}

function skillResult(
  tenantId: string,
  status: TerminalStatus,
  evidence: ReturnType<typeof evidenceRef>[],
  skillId: LieyingSkillId = 'lieying/discover-buyers',
) {
  return {
    status,
    skillId,
    data: { candidateCount: 1 },
    evidenceRefs: evidence,
    telemetry: TELEMETRY,
    nextHandoffs: ['zhiyin/score-buyer-opportunity'],
  }
}
