import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  expectPortableDatabaseParity,
  type PortableAgentModule,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import {
  createCanonicalCandidateCompany,
  createDiscoveryRunDefinition,
  createLieyingPortableModule,
  createRawDiscoveryEvidence,
} from '@aivoya/buyer-qualification'
import {
  computeAgentCanonicalFingerprint,
  lieyingVerifyCompanyIdentityInputSchema,
  type LieyingVerifyCompanyIdentityInput,
} from '@aivoya/contracts'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import { DiscoveryStore } from '../discovery/discovery-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction } from '../tenant-transaction.js'
import { AgentRunStore } from './agent-run-store.js'
import {
  LieyingVerificationRuntime,
  createLieyingCandidateReadPorts,
  projectLieyingRawEvidence,
} from './lieying-verification-runtime.js'

const AS_OF = '2026-08-14T00:00:00.000Z'
const STARTED_AT = '2026-08-14T00:00:01.000Z'
const COMPLETED_AT = '2026-08-14T00:00:02.000Z'

describe('LieyingVerificationRuntime PostgreSQL parity', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  const discovery = new DiscoveryStore()
  const runs = new AgentRunStore()
  const portableModule = createLieyingPortableModule()

  beforeAll(() => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
  })

  afterAll(async () => {
    await Promise.all([admin.$disconnect(), worker.$disconnect()])
  })

  it.each([
    ['completed', { resolvedCompanyId: true, includeDomain: true }],
    ['needs_review', { resolvedCompanyId: true, includeDomain: false }],
    ['stopped', { resolvedCompanyId: true, includeDomain: true, stale: true }],
    ['failed', { resolvedCompanyId: true, includeDomain: true, tamperContentIdentity: true }],
  ] as const)('persists %s with file-equivalent semantics and zero domain/handoff side effects', async (
    expectedStatus,
    options,
  ) => {
    const seeded = await seedExecution(options)
    const filePrepared = await prepareFileEquivalent(seeded.input, seeded.fixture)
    const beforeCandidate = await admin.buyerDiscoveryCandidate.findUniqueOrThrow({
      where: { id: seeded.fixture.candidate.id },
    })

    const outcome = await execute(seeded)

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe(expectedStatus)
    const secondaryArtifactCount = expectedStatus === 'completed' || expectedStatus === 'needs_review' ? 1 : 0
    await expect(admin.agentArtifact.count({ where: { tenantId: seeded.tenantId, agentRunId: seeded.agentRunId } }))
      .resolves.toBe(1 + secondaryArtifactCount)
    await expect(admin.agentArtifactEvidence.count({
      where: { tenantId: seeded.tenantId, artifact: { agentRunId: seeded.agentRunId } },
    })).resolves.toBe(secondaryArtifactCount * 2 * seeded.fixture.evidence.length)
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: seeded.agentRunId } }))
      .resolves.toMatchObject({ status: expectedStatus, agentId: 'lieying' })
    await expect(admin.agentSkillRun.findUniqueOrThrow({ where: { id: seeded.skillRunId } }))
      .resolves.toMatchObject({
        status: expectedStatus,
        skillId: 'lieying/verify-company-identity',
        primaryArtifactId: outcome.storage.primaryArtifactId,
      })
    await expect(admin.buyerDiscoveryCandidate.findUniqueOrThrow({ where: { id: seeded.fixture.candidate.id } }))
      .resolves.toEqual(beforeCandidate)
    await expect(admin.outboxEvent.count({ where: { tenantId: seeded.tenantId } })).resolves.toBe(0)
    const receipt = await admin.agentArtifact.findUniqueOrThrow({
      where: { id: outcome.storage.primaryArtifactId },
    })
    expect(receipt).toMatchObject({
      tenantId: seeded.tenantId,
      agentRunId: seeded.agentRunId,
      agentSkillRunId: seeded.skillRunId,
      artifactType: 'skill_result',
      schemaVersion: 'agent-skill-result/1',
      canonicalJson: outcome.prepared.result,
      contentFingerprint: computeAgentCanonicalFingerprint(outcome.prepared.result),
      nativeFingerprint: null,
    })

    if (secondaryArtifactCount === 1) {
      const preparedArtifact = outcome.prepared.artifacts[0]!
      const stored = await admin.agentArtifact.findFirstOrThrow({
        where: {
          tenantId: seeded.tenantId,
          agentRunId: seeded.agentRunId,
          artifactType: preparedArtifact.artifactType,
        },
      })
      expect(stored).toMatchObject({
        artifactKey: preparedArtifact.artifactId,
        artifactType: preparedArtifact.artifactType,
        artifactVersion: preparedArtifact.version,
        schemaVersion: preparedArtifact.schemaVersion,
        nativeFingerprint: preparedArtifact.fingerprint,
        canonicalJson: preparedArtifact.canonicalJson,
      })
      const evidenceRows = await admin.agentArtifactEvidence.findMany({
        where: { tenantId: seeded.tenantId, artifactId: stored.id },
        orderBy: { evidenceId: 'asc' },
      })
      expect(evidenceRows.map(({ evidenceId }) => evidenceId))
        .toEqual(seeded.fixture.evidence.map(({ id }) => id).sort(compareUtf16))
    }
  })

  it('converges concurrent identical execution and exact replay without row growth', async () => {
    const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })

    const [first, second] = await Promise.all([execute(seeded), execute(seeded)])
    const before = await graphCounts(seeded)
    const replay = await execute(seeded)
    const after = await graphCounts(seeded)

    expect(first.prepared).toEqual(second.prepared)
    expect(replay.prepared).toEqual(first.prepared)
    expect(after).toEqual(before)
    expect(before).toEqual({ runs: 1, skills: 1, artifacts: 2, evidence: seeded.fixture.evidence.length * 2 })
    expect([first.storage.skillRunReplayed, second.storage.skillRunReplayed].sort())
      .toEqual([false, true])
    expect(replay.storage).toMatchObject({ skillRunReplayed: true, artifactsReplayed: true })
  })

  it.each([
    ['discoveryRunId', { discoveryRunId: 'discovery-run:rebound' }],
    ['resolvedCompanyId', { resolvedCompanyId: 'company-rebound', entityId: 'company-rebound' }],
  ] as const)('rejects synchronously re-signed %s tampering before every Worker write', async (
    _label,
    changes,
  ) => {
    const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })
    const module = tamperingModule((prepared) => resignCompletedArtifact(prepared, changes))

    await expect(new LieyingVerificationRuntime({
      prisma: worker,
      discovery,
      module,
    }).executeClaimedRun(execution(seeded))).rejects.toMatchObject({
      code: 'POSTGRES_LIEYING_PREPARED_INVALID',
    })

    await assertNoWorkerWrites(seeded)
  })

  it('rolls back Skill, result, artifact, evidence and terminal writes when append fails', async () => {
    const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })
    class FailingAppendRunStore extends AgentRunStore {
      override async appendArtifact(): Promise<never> {
        throw new Error('injected append failure')
      }
    }

    await expect(new LieyingVerificationRuntime({
      prisma: worker,
      discovery,
      runs: new FailingAppendRunStore(),
    }).executeClaimedRun(execution(seeded))).rejects.toThrow('injected append failure')

    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: seeded.agentRunId } }))
      .resolves.toMatchObject({ status: 'running' })
    await expect(admin.agentSkillRun.count({ where: { agentRunId: seeded.agentRunId } })).resolves.toBe(0)
    await expect(admin.agentArtifact.count({ where: { agentRunId: seeded.agentRunId } })).resolves.toBe(0)
    await expect(admin.agentArtifactEvidence.count({
      where: { artifact: { agentRunId: seeded.agentRunId } },
    })).resolves.toBe(0)
  })

  it.each(['after-finish-skill', 'after-finish-run'] as const)(
    '%s fault rolls back receipt, secondary artifact, evidence, Skill and terminal Run writes',
    async (stage) => {
      const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })
      class FailingFinishRunStore extends AgentRunStore {
        override async finishSkillRun(...args: Parameters<AgentRunStore['finishSkillRun']>) {
          const result = await super.finishSkillRun(...args)
          if (stage === 'after-finish-skill') throw new Error('INJECTED_AFTER_FINISH_SKILL')
          return result
        }

        override async finishRun(...args: Parameters<AgentRunStore['finishRun']>) {
          const result = await super.finishRun(...args)
          if (stage === 'after-finish-run') throw new Error('INJECTED_AFTER_FINISH_RUN')
          return result
        }
      }

      await expect(new LieyingVerificationRuntime({
        prisma: worker,
        discovery,
        runs: new FailingFinishRunStore(),
      }).executeClaimedRun(execution(seeded))).rejects.toThrow(/^INJECTED_AFTER_FINISH_/)

      await assertNoWorkerWrites(seeded)
    },
  )

  it('rejects changed input under the same idempotency identity before Worker writes', async () => {
    const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })
    const secondRunId = randomUUID()
    const changed = lieyingVerifyCompanyIdentityInputSchema.parse({
      ...seeded.input,
      context: {
        ...seeded.input.context,
        agentRunId: secondRunId,
        skillRunId: randomUUID(),
        asOf: '2026-08-14T00:00:03.000Z',
      },
    })
    const context = { tenantId: seeded.tenantId, actorId: seeded.actorId, requestId: seeded.requestId }

    await expect(withTenantTransaction(context, (tx) => runs.createRun(tx, context, {
      agentRunId: secondRunId,
      agentId: 'lieying',
      contractVersion: 'lieying-runtime/1',
      schemaVersion: 'agent-portable-case/1',
      idempotencyKey: seeded.input.context.idempotencyKey,
      backgroundJobId: seeded.claim.jobId,
      input: changed,
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })

    await assertNoWorkerWrites(seeded)
    await expect(admin.agentRun.count({ where: { id: secondRunId } })).resolves.toBe(0)
  })

  it('rejects stale claim identity before any worker write', async () => {
    const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })

    await expect(new LieyingVerificationRuntime({ prisma: worker, discovery }).executeClaimedRun({
      ...execution(seeded),
      claim: { ...seeded.claim, generation: seeded.claim.generation + 1 },
    })).rejects.toThrow()

    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: seeded.agentRunId } }))
      .resolves.toMatchObject({ status: 'running' })
    await expect(admin.agentSkillRun.count({ where: { agentRunId: seeded.agentRunId } })).resolves.toBe(0)
    await expect(admin.agentArtifact.count({ where: { agentRunId: seeded.agentRunId } })).resolves.toBe(0)
  })

  it.each([
    ['wrong attempt', 'wrong-attempt'],
    ['terminal Job', 'terminal-job'],
    ['missing unfinished attempt', 'missing-attempt'],
  ] as const)('rejects %s before every Worker write', async (_label, mode) => {
    const seeded = await seedExecution(
      { resolvedCompanyId: true, includeDomain: true },
      { createAttempt: mode !== 'missing-attempt' },
    )
    if (mode === 'terminal-job') {
      await admin.backgroundJob.update({
        where: { id: seeded.claim.jobId },
        data: {
          status: 'SUCCEEDED',
          result: {},
          progress: 100,
          finishedAt: new Date(COMPLETED_AT),
        },
      })
    }
    const claim = mode === 'wrong-attempt'
      ? { ...seeded.claim, attemptNumber: 2 }
      : seeded.claim

    await expect(new LieyingVerificationRuntime({ prisma: worker, discovery }).executeClaimedRun({
      ...execution(seeded),
      claim,
    })).rejects.toThrow()

    await assertNoWorkerWrites(seeded)
  })

  it('revalidates a claim invalidated during prepare and rolls back all Worker writes', async () => {
    const seeded = await seedExecution({ resolvedCompanyId: true, includeDomain: true })
    const invalidatingModule: PortableAgentModule = {
      agentId: portableModule.agentId,
      moduleVersion: portableModule.moduleVersion,
      skillIds: portableModule.skillIds,
      async prepare(context, input, ports) {
        const prepared = await portableModule.prepare(context, input, ports)
        await admin.backgroundJob.update({
          where: { id: seeded.claim.jobId },
          data: { generation: 2, attemptCount: 2 },
        })
        return prepared
      },
    }

    await expect(new LieyingVerificationRuntime({
      prisma: worker,
      discovery,
      module: invalidatingModule,
    }).executeClaimedRun(execution(seeded))).rejects.toThrow()

    await assertNoWorkerWrites(seeded)
  })

  it('rejects a foreign-tenant claim/run pairing and does not leak transaction GUC state', async () => {
    const local = await seedExecution({ resolvedCompanyId: true, includeDomain: true })
    const foreign = await seedExecution({ resolvedCompanyId: true, includeDomain: true })

    await expect(new LieyingVerificationRuntime({ prisma: worker, discovery }).executeClaimedRun({
      ...execution(local),
      claim: foreign.claim,
    })).rejects.toMatchObject({ code: 'POSTGRES_LIEYING_RUN_MISMATCH' })

    await assertNoWorkerWrites(local)
    const guc = await worker.$queryRaw<Array<{
      tenantId: string | null
      actorId: string | null
      requestId: string | null
    }>>`
      SELECT
        NULLIF(current_setting('app.tenant_id', true), '') AS "tenantId",
        NULLIF(current_setting('app.actor_id', true), '') AS "actorId",
        NULLIF(current_setting('app.request_id', true), '') AS "requestId"
    `
    expect(guc).toEqual([{ tenantId: null, actorId: null, requestId: null }])
  })

  it('enforces real app, worker and PUBLIC ACL boundaries for Lieying execution tables', async () => {
    const app = createDatabaseClient(getPostgres16Fixture().urls.app)
    try {
      const [privileges] = await admin.$queryRaw<Array<{
        appSkillInsert: boolean
        appArtifactInsert: boolean
        workerRunInsert: boolean
        workerDiscoveryInsert: boolean
        publicWriteCount: bigint
      }>>`
        SELECT
          has_table_privilege('aivoya_app', 'agent_skill_runs', 'INSERT') AS "appSkillInsert",
          has_table_privilege('aivoya_app', 'agent_artifacts', 'INSERT') AS "appArtifactInsert",
          has_table_privilege('aivoya_worker', 'agent_runs', 'INSERT') AS "workerRunInsert",
          has_table_privilege('aivoya_worker', 'buyer_discovery_candidates', 'INSERT') AS "workerDiscoveryInsert",
          (
            SELECT COUNT(*)
            FROM information_schema.role_table_grants
            WHERE grantee = 'PUBLIC'
              AND table_schema = 'public'
              AND table_name = ANY(ARRAY[
                'agent_runs', 'agent_skill_runs', 'agent_artifacts', 'agent_artifact_evidence',
                'buyer_discovery_candidates', 'buyer_discovery_raw_evidence'
              ])
              AND privilege_type = ANY(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])
          ) AS "publicWriteCount"
      `
      expect(privileges).toEqual({
        appSkillInsert: false,
        appArtifactInsert: false,
        workerRunInsert: false,
        workerDiscoveryInsert: false,
        publicWriteCount: 0n,
      })
      await expect(app.$executeRawUnsafe('INSERT INTO agent_skill_runs DEFAULT VALUES')).rejects.toThrow()
      await expect(app.$executeRawUnsafe('INSERT INTO agent_artifacts DEFAULT VALUES')).rejects.toThrow()
      await expect(worker.$executeRawUnsafe('INSERT INTO agent_runs DEFAULT VALUES')).rejects.toThrow()
      await expect(worker.$executeRawUnsafe('INSERT INTO buyer_discovery_candidates DEFAULT VALUES')).rejects.toThrow()
    } finally {
      await app.$disconnect()
    }
  })

  interface SeededExecution {
    readonly tenantId: string
    readonly actorId: string
    readonly requestId: string
    readonly agentRunId: string
    readonly skillRunId: string
    readonly claim: { readonly jobId: string, readonly generation: number, readonly attemptNumber: number }
    readonly input: LieyingVerifyCompanyIdentityInput
    readonly fixture: ReturnType<typeof candidateFixture>
  }

  async function seedExecution(
    options: FixtureOptions,
    runtimeOptions: { readonly createAttempt?: boolean } = {},
  ): Promise<SeededExecution> {
    const actorId = randomUUID()
    const tenantId = randomUUID()
    const requestId = randomUUID()
    await admin.user.create({ data: {
      id: actorId,
      emailNormalized: `lieying-pg-${randomUUID()}@aivoya.local`,
      displayName: 'Lieying parity actor',
    } })
    await admin.tenant.create({ data: {
      id: tenantId,
      slug: `lieying-parity-${randomUUID().slice(0, 12)}`,
      name: 'Lieying parity tenant',
      createdById: actorId,
    } })
    await admin.membership.create({ data: { tenantId, userId: actorId, status: 'ACTIVE' } })
    const fixture = candidateFixture(tenantId, options)
    const appContext = { tenantId, actorId, requestId }
    await withTenantTransaction(appContext, (tx) => discovery.persist(tx, appContext, {
      evidence: fixture.evidence,
      run: fixture.run,
      candidates: [fixture.candidate],
    }))

    const jobId = randomUUID()
    await admin.backgroundJob.create({ data: {
      id: jobId,
      tenantId,
      type: 'agent.run.v1',
      businessKey: `agent-run:${randomUUID()}`,
      requestedById: actorId,
      requestId,
      input: {},
    } })
    const agentRunId = randomUUID()
    const skillRunId = randomUUID()
    const input = buildInput({
      tenantId,
      actorId,
      agentRunId,
      skillRunId,
      fixture,
      ...(options.tamperContentIdentity ? { contentFingerprint: '0'.repeat(64) } : {}),
    })
    await withTenantTransaction(appContext, (tx) => runs.createRun(tx, appContext, {
      agentRunId,
      agentId: 'lieying',
      contractVersion: 'lieying-runtime/1',
      schemaVersion: 'agent-portable-case/1',
      idempotencyKey: input.context.idempotencyKey,
      backgroundJobId: jobId,
      input,
    }))
    await admin.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', generation: 1, attemptCount: 1, startedAt: new Date(STARTED_AT) },
    })
    if (runtimeOptions.createAttempt !== false) {
      await admin.jobAttempt.create({ data: {
        tenantId,
        backgroundJobId: jobId,
        generation: 1,
        attemptNumber: 1,
        workerId: 'worker-lieying-parity-test',
        startedAt: new Date(STARTED_AT),
      } })
    }
    return {
      tenantId,
      actorId,
      requestId,
      agentRunId,
      skillRunId,
      claim: { jobId, generation: 1, attemptNumber: 1 },
      input,
      fixture,
    }
  }

  function execution(seeded: SeededExecution) {
    return {
      claim: seeded.claim,
      agentRunId: seeded.agentRunId,
      skillRunId: seeded.skillRunId,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    }
  }

  function execute(seeded: SeededExecution) {
    return new LieyingVerificationRuntime({ prisma: worker, discovery }).executeClaimedRun(execution(seeded))
  }

  async function prepareFileEquivalent(
    input: LieyingVerifyCompanyIdentityInput,
    fixture: ReturnType<typeof candidateFixture>,
  ): Promise<PreparedAgentExecution> {
    const ports = createLieyingCandidateReadPorts({
      tenantId: input.context.tenantId,
      input,
      snapshot: { candidate: fixture.candidate, evidence: fixture.evidence },
    })
    return portableModule.prepare(structuredClone(input.context), structuredClone(input), ports)
  }

  async function graphCounts(seeded: SeededExecution) {
    const [runCount, skillCount, artifactCount, evidenceCount] = await Promise.all([
      admin.agentRun.count({ where: { id: seeded.agentRunId } }),
      admin.agentSkillRun.count({ where: { agentRunId: seeded.agentRunId } }),
      admin.agentArtifact.count({ where: { agentRunId: seeded.agentRunId } }),
      admin.agentArtifactEvidence.count({ where: { artifact: { agentRunId: seeded.agentRunId } } }),
    ])
    return { runs: runCount, skills: skillCount, artifacts: artifactCount, evidence: evidenceCount }
  }

  async function assertNoWorkerWrites(seeded: SeededExecution): Promise<void> {
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: seeded.agentRunId } }))
      .resolves.toMatchObject({ status: 'running', completedAt: null })
    await expect(admin.agentSkillRun.count({ where: { agentRunId: seeded.agentRunId } })).resolves.toBe(0)
    await expect(admin.agentArtifact.count({ where: { agentRunId: seeded.agentRunId } })).resolves.toBe(0)
    await expect(admin.agentArtifactEvidence.count({
      where: { artifact: { agentRunId: seeded.agentRunId } },
    })).resolves.toBe(0)
  }

  function tamperingModule(
    mutate: (prepared: PreparedAgentExecution) => PreparedAgentExecution,
  ): PortableAgentModule {
    return {
      agentId: portableModule.agentId,
      moduleVersion: portableModule.moduleVersion,
      skillIds: portableModule.skillIds,
      prepare: (context, input, ports) => portableModule.prepare(context, input, ports).then(mutate),
    }
  }
})

interface FixtureOptions {
  readonly resolvedCompanyId: boolean
  readonly includeDomain: boolean
  readonly stale?: boolean
  readonly tamperContentIdentity?: boolean
}

function candidateFixture(tenantId: string, options: FixtureOptions) {
  const suffix = randomUUID()
  const raw = createRawDiscoveryEvidence({
    tenantId,
    providerId: 'importyeti',
    providerRecordId: `buyer-${suffix}`,
    payload: { name: 'Parity Buyer', domain: 'parity-buyer.example' },
    retrievedAt: '2026-08-13T00:00:00.000Z',
    evidence: {
      tenantId,
      referenceKind: 'canonical',
      sourceType: 'public_business',
      sourceId: `listing-${suffix}`,
      claim: 'Parity Buyer has a current public business listing.',
      capturedAt: '2026-08-13T00:00:00.000Z',
      ...(options.stale ? { expiresAt: '2026-08-13T12:00:00.000Z' } : {}),
      confidence: 0.9,
      critical: false,
    },
  })
  const reference = { tenantId, rawEvidenceId: raw.id }
  const run = createDiscoveryRunDefinition({
    evidence: [raw],
    draft: {
      tenantId,
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'buyer-search/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      startedAt: '2026-08-13T00:00:00.000Z',
      completedAt: '2026-08-13T00:01:00.000Z',
      providerRequests: [{
        tenantId,
        providerId: 'importyeti',
        providerRequestId: `request-${suffix}`,
        requestFingerprint: 'c'.repeat(64),
        requestedAt: '2026-08-13T00:00:00.000Z',
        rawEvidenceRefs: [reference],
      }],
      warnings: [],
    },
  })
  const facts = [
    { key: 'companyName', state: 'OBSERVED' as const, value: 'Parity Buyer', evidenceRefs: [reference], explanation: 'Explicit company name.' },
    ...(options.includeDomain
      ? [{ key: 'domain', state: 'OBSERVED' as const, value: 'parity-buyer.example', evidenceRefs: [reference], explanation: 'Explicit company domain.' }]
      : []),
    { key: 'isOperating', state: 'OBSERVED' as const, value: true, evidenceRefs: [reference], explanation: 'Explicit current operating status.' },
  ]
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run,
    evidence: [raw],
    draft: {
      tenantId,
      ...(options.resolvedCompanyId ? { resolvedCompanyId: `company-${suffix}` } : {}),
      discoveryRunId: run.id,
      discoveredAt: '2026-08-13T00:01:00.000Z',
      providerIdentities: [{
        tenantId,
        providerId: 'importyeti',
        state: 'OBSERVED',
        confidence: 0.9,
        providerCompanyId: `company-${suffix}`,
        evidenceRefs: [reference],
        provenance: { evidenceRefs: [reference] },
      }],
      facts,
      conflicts: [],
      provenance: { tenantId, discoveryRunId: run.id, evidenceRefs: [reference] },
      warnings: [],
    },
  })
  return { evidence: [raw], run, candidate }
}

function buildInput(input: {
  readonly tenantId: string
  readonly actorId: string
  readonly agentRunId: string
  readonly skillRunId: string
  readonly fixture: ReturnType<typeof candidateFixture>
  readonly contentFingerprint?: string
}): LieyingVerifyCompanyIdentityInput {
  const evidence = [...input.fixture.evidence].sort((left, right) => compareUtf16(left.id, right.id))
  return lieyingVerifyCompanyIdentityInputSchema.parse({
    context: {
      tenantId: input.tenantId,
      actorId: input.actorId,
      agentId: 'lieying',
      agentRunId: input.agentRunId,
      skillRunId: input.skillRunId,
      productProfileVersion: input.fixture.run.productQualificationProfileVersion,
      productProfileFingerprint: input.fixture.run.productQualificationProfileFingerprint,
      idempotencyKey: `lieying-postgres-${randomUUID()}`,
      asOf: AS_OF,
    },
    data: {
      candidateArtifact: {
        artifactId: `candidate-artifact-${input.fixture.candidate.fingerprint}`,
        artifactType: 'candidate_company',
        schemaVersion: 'candidate-company/v1',
        version: '1.0.0',
        fingerprint: input.fixture.candidate.fingerprint,
        contentFingerprint: input.contentFingerprint ?? computeAgentCanonicalFingerprint({
          candidate: input.fixture.candidate,
          evidence,
        }),
        tenantId: input.tenantId,
        entityId: input.fixture.candidate.id,
        rawEvidenceIds: evidence.map(({ id }) => id),
      },
    },
    evidenceRefs: evidence.map(projectLieyingRawEvidence),
  })
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function resignCompletedArtifact(
  prepared: PreparedAgentExecution,
  changes: { readonly discoveryRunId?: string, readonly resolvedCompanyId?: string, readonly entityId?: string },
): PreparedAgentExecution {
  const tampered = structuredClone(prepared)
  const result = tampered.result as typeof tampered.result & {
    data: {
      discoveryRunId: string
      resolvedCompanyId: string
      artifact: Record<string, unknown>
    }
  }
  const artifact = tampered.artifacts[0]!
  const canonical = {
    ...artifact.canonicalJson,
    ...(changes.discoveryRunId ? { discoveryRunId: changes.discoveryRunId } : {}),
    ...(changes.resolvedCompanyId ? { resolvedCompanyId: changes.resolvedCompanyId } : {}),
    ...(changes.entityId ? { entityId: changes.entityId } : {}),
  }
  const content = { ...canonical }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
    delete content[field]
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  const artifactId = `verified-company-identity:${fingerprint}`
  const signed = { ...canonical, artifactId, fingerprint, contentFingerprint: fingerprint }
  artifact.artifactId = artifactId
  artifact.entityId = String(signed.entityId)
  artifact.fingerprint = fingerprint
  artifact.canonicalJson = signed
  result.data = {
    ...result.data,
    ...(changes.discoveryRunId ? { discoveryRunId: changes.discoveryRunId } : {}),
    ...(changes.resolvedCompanyId ? { resolvedCompanyId: changes.resolvedCompanyId } : {}),
    artifact: signed,
  }
  return tampered
}
