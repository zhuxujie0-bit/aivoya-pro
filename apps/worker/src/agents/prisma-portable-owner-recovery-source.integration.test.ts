import { randomUUID } from 'node:crypto'

import type { PortableAgentModule } from '@aivoya/agent-portable-runtime'
import type { AgentSkillInput } from '@aivoya/contracts'
import { createDatabaseClient, PortableAgentExecutionStore } from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { PrismaPortableOwnerRecoverySource } from './prisma-portable-owner-recovery-source.js'
import { PrismaAgentRunPipelinePersistence } from './prisma-agent-run-pipeline-persistence.js'
import { AgentRunPipeline } from './agent-run-pipeline.js'

const NOW = new Date('2026-08-14T07:00:00.000Z')
const SKILL_ID = 'xiwei/build-product-profile' as const

describe('PrismaPortableOwnerRecoverySource PostgreSQL recovery claim', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  let tenantId: string
  let actorId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `portable-recovery-${randomUUID()}@aivoya.local`, displayName: 'Recovery actor',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `portable-recovery-${randomUUID()}`, name: 'Recovery tenant', createdById: actor.id,
    } })).id
    await admin.membership.create({ data: { tenantId, userId: actorId } })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('leases a core-terminal Workflow whose Owner Run completion is pending', async () => {
    const jobId = randomUUID()
    const runId = randomUUID()
    const requestId = randomUUID()
    await admin.backgroundJob.create({ data: { id: jobId, tenantId, type: 'agent.portable.v1',
      businessKey: `recovery:${randomUUID()}`, status: 'RUNNING', generation: 0, attemptCount: 1,
      requestedById: actorId, requestId, input: {}, startedAt: NOW } })
    await admin.agentRun.create({ data: { id: runId, tenantId, agentId: 'xiwei',
      actorKind: 'LONG_LIVED', runKey: `job:${jobId}:0:1`, chainId: randomUUID(), jobId,
      jobGeneration: 0, jobAttemptNumber: 1, goal: 'Recover Owner completion.',
      profileVersion: 'profile/1', profileDigest: 'a'.repeat(64), tuningVersion: 'tuning/1',
      runtimeVersion: 'portable/1', startedAt: NOW } })
    const execution = { claim: { tenantId, jobId, generation: 0, attemptNumber: 1 },
      ownerAgentRunId: runId, workflowExecutionId: randomUUID(), workflowRunAttemptId: randomUUID(),
      skillExecutionId: randomUUID(), primaryArtifactId: randomUUID(), skillAttempt: 1,
      idempotencyScope: 'portable:recovery', idempotencyKey: `recovery:${jobId}`,
      contractVersion: 'contract/1', schemaVersion: 'agent-skill-result/1',
      productProfileVersion: 'profile/1', productProfileFingerprint: 'a'.repeat(64), asOf: NOW,
      safeInputSnapshot: { operation: 'build-product-profile' }, startedAt: NOW,
      completedAt: new Date(NOW.getTime() + 1_000) }
    await new PortableAgentExecutionStore({ prisma: worker, module: module(), adapter: {
      reconstructInput(_snapshot: unknown, identity: { agentRunId: string, skillRunId: string }): AgentSkillInput {
        return { context: { tenantId, actorId, agentId: 'xiwei', agentRunId: identity.agentRunId,
          skillRunId: identity.skillRunId, productProfileVersion: 'profile/1',
          productProfileFingerprint: 'a'.repeat(64), idempotencyKey: execution.idempotencyKey,
          asOf: NOW.toISOString() }, data: { operation: 'build-product-profile' }, evidenceRefs: [evidence()] }
      }, resolveSkillId: () => SKILL_ID, buildReadPorts: async () => ({}) as never,
    } }).executeClaimed(execution)

    const source = new PrismaPortableOwnerRecoverySource('xiwei', worker,
      { listActiveTenantIds: async () => [tenantId] } as never, 'recovery-test')
    const items = await source.listRecoverable(10)

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ run: { id: runId, actorId }, terminal: {
      status: 'SUCCEEDED', outcome: 'UNKNOWN', outputRefs: [{
        kind: 'controlled-artifact', id: execution.primaryArtifactId,
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
      }],
    } })
    await source.markRecoveryFailed(items[0]!)
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: runId } }))
      .resolves.toMatchObject({ status: 'SUCCEEDED', businessOutcome: 'UNKNOWN',
        recoveryLeaseOwner: 'recovery-test', recoveryAttempts: 1 })
    const genericRecovery = new PrismaAgentRunPipelinePersistence('xiwei', worker, undefined,
      { listActiveTenantIds: async () => [tenantId] } as never, 'generic-recovery-test')
    await expect(genericRecovery.listRecoverable(10)).resolves.toEqual([])
    await admin.agentRun.update({ where: { id: runId }, data: {
      recoveryAvailableAt: new Date(Date.now() - 1_000),
    } })
    const retried = await source.listRecoverable(10)
    expect(retried).toHaveLength(1)
    expect(retried[0]!.terminal.outputRefs).toEqual(items[0]!.terminal.outputRefs)
    await expect(admin.agentRun.findUniqueOrThrow({ where: { id: runId } }))
      .resolves.toMatchObject({ status: 'SUCCEEDED', businessOutcome: 'UNKNOWN',
        recoveryLeaseOwner: 'recovery-test', recoveryAttempts: 2 })

    const pipeline = new AgentRunPipeline({
      persistence: new PrismaAgentRunPipelinePersistence('xiwei', worker),
      generator: { generate: async () => [] },
    })
    await pipeline.resume(retried[0]!.run, retried[0]!.terminal)
    await expect(admin.agentRunJournalEntry.findMany({
      where: { runId }, orderBy: { sequence: 'asc' }, select: { kind: true, refs: true },
    })).resolves.toEqual([
      { kind: 'OUTPUT_REFERENCED', refs: retried[0]!.terminal.outputRefs },
      { kind: 'RUN_TERMINATED', refs: [] },
    ])
    expect(await admin.agentRunSummary.count({ where: { runId, kind: 'FINAL' } })).toBe(1)
    expect(await admin.agentReflection.count({ where: { runId, reflectionKey: 'final' } })).toBe(1)
  })

  function module(): PortableAgentModule {
    return { agentId: 'xiwei', moduleVersion: 'xiwei/1', skillIds: [SKILL_ID], prepare: async () => ({
      tenantId, result: { status: 'completed', skillId: SKILL_ID, data: { ok: true },
        evidenceRefs: [evidence()], telemetry: { durationMs: 1, toolCalls: 0,
          modelVersion: 'deterministic/1', promptVersion: 'none/1' }, nextHandoffs: [] },
      artifacts: [], domainMutations: [], evidenceProjections: [evidence()],
    }) }
  }

  function evidence() {
    return { id: 'evidence-1', tenantId, referenceKind: 'knowledge_evidence' as const,
      sourceType: 'tenant_document' as const, sourceId: 'source-1', claim: 'Grounded claim.',
      capturedAt: NOW.toISOString(), confidence: 0.9 }
  }
})
