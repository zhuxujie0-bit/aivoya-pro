import { randomUUID } from 'node:crypto'

import type { PortableAgentModule } from '@aivoya/agent-portable-runtime'
import type { AgentSkillInput } from '@aivoya/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../index.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { ControlledArtifactResolver } from './controlled-artifact-resolver.js'
import { PortableAgentExecutionStore } from './portable-agent-execution-store.js'

const NOW = new Date('2026-08-14T07:00:00.000Z')
const SKILL_ID = 'xiwei/build-product-profile' as const

describe('PortableAgentExecutionStore PostgreSQL transaction', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  let tenantId: string
  let actorId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `portable-core-${randomUUID()}@aivoya.local`, displayName: 'Portable core actor',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `portable-core-${randomUUID()}`, name: 'Portable core tenant', createdById: actor.id,
    } })).id
    await admin.membership.create({ data: { tenantId, userId: actorId } })
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('atomically closes primary receipt, secondary Artifact and exact Evidence after a fenced claim', async () => {
    const seeded = await seedOwnerRun()
    const execution = executionInput(seeded)
    const store = new PortableAgentExecutionStore({ prisma: worker, module: module(), adapter: adapter(execution) })

    const outcome = await store.executeClaimed(execution)

    expect(outcome).toMatchObject({ replayed: false, status: 'completed',
      workflowExecutionId: execution.workflowExecutionId, primaryArtifactId: execution.primaryArtifactId })
    const [workflow, skill, artifacts, evidence] = await Promise.all([
      admin.agentWorkflowExecution.findUniqueOrThrow({ where: { id: execution.workflowExecutionId } }),
      admin.agentSkillExecution.findUniqueOrThrow({ where: { id: execution.skillExecutionId } }),
      admin.agentExecutionArtifact.findMany({ where: { workflowExecutionId: execution.workflowExecutionId } }),
      admin.agentExecutionArtifactEvidence.findMany({ where: { artifact: {
        workflowExecutionId: execution.workflowExecutionId,
      } } }),
    ])
    expect(workflow.status).toBe('completed')
    expect(skill).toMatchObject({ status: 'completed', primaryArtifactId: execution.primaryArtifactId })
    expect(artifacts).toHaveLength(2)
    expect(evidence).toHaveLength(2)

    const reference = await admin.$transaction(async (tx) => new ControlledArtifactResolver().resolve(tx, {
      tenantId, agentId: 'xiwei', ownerAgentRunId: execution.ownerAgentRunId,
      workflowExecutionId: execution.workflowExecutionId, artifactId: execution.primaryArtifactId,
    }))
    expect(reference).toEqual({ kind: 'controlled-artifact', id: execution.primaryArtifactId,
      contentHash: expect.stringMatching(/^[0-9a-f]{64}$/u), capturedAt: expect.any(String) })
  })

  async function seedOwnerRun() {
    const backgroundJobId = randomUUID()
    const ownerAgentRunId = randomUUID()
    const requestId = randomUUID()
    await admin.backgroundJob.create({ data: {
      id: backgroundJobId, tenantId, type: 'agent.portable.v1', businessKey: `portable:${randomUUID()}`,
      status: 'RUNNING', generation: 0, attemptCount: 1, requestedById: actorId, requestId,
      input: {}, startedAt: NOW,
    } })
    await admin.agentRun.create({ data: {
      id: ownerAgentRunId, tenantId, agentId: 'xiwei', actorKind: 'LONG_LIVED',
      runKey: `job:${backgroundJobId}:0:1`, chainId: randomUUID(), jobId: backgroundJobId,
      jobGeneration: 0, jobAttemptNumber: 1, goal: 'Execute provider-neutral Portable Skill.',
      profileVersion: 'profile/1', profileDigest: 'a'.repeat(64), tuningVersion: 'tuning/1',
      runtimeVersion: 'portable/1', startedAt: NOW,
    } })
    return { backgroundJobId, ownerAgentRunId, requestId }
  }

  function executionInput(seeded: Awaited<ReturnType<typeof seedOwnerRun>>) {
    return { claim: { tenantId, jobId: seeded.backgroundJobId, generation: 0, attemptNumber: 1 },
      ownerAgentRunId: seeded.ownerAgentRunId, workflowExecutionId: randomUUID(),
      workflowRunAttemptId: randomUUID(), skillExecutionId: randomUUID(), primaryArtifactId: randomUUID(),
      skillAttempt: 1, idempotencyScope: 'portable:xiwei/build-product-profile:1',
      idempotencyKey: `product:${seeded.backgroundJobId}`, contractVersion: 'contract/1',
      schemaVersion: 'agent-skill-result/1', productProfileVersion: 'profile/1',
      productProfileFingerprint: 'a'.repeat(64), asOf: NOW,
      safeInputSnapshot: { operation: 'build-product-profile', productId: 'product-1' },
      startedAt: NOW, completedAt: new Date(NOW.getTime() + 1_000) }
  }

  function adapter(execution: ReturnType<typeof executionInput>) {
    return {
      reconstructInput(_snapshot: unknown, identity: { agentRunId: string, skillRunId: string }): AgentSkillInput {
        return { context: { tenantId, actorId, agentId: 'xiwei', agentRunId: identity.agentRunId,
          skillRunId: identity.skillRunId, productProfileVersion: 'profile/1',
          productProfileFingerprint: 'a'.repeat(64), idempotencyKey: execution.idempotencyKey,
          asOf: NOW.toISOString() }, data: { operation: 'build-product-profile', productId: 'product-1' },
        evidenceRefs: [evidence()] }
      },
      resolveSkillId: () => SKILL_ID,
      buildReadPorts: async () => ({}) as never,
    }
  }

  function module(): PortableAgentModule {
    return { agentId: 'xiwei', moduleVersion: 'xiwei/1', skillIds: [SKILL_ID],
      prepare: async () => ({ tenantId, result: { status: 'completed', skillId: SKILL_ID,
        data: { productId: 'product-1' }, evidenceRefs: [evidence()], telemetry: {
          durationMs: 10, toolCalls: 0, modelVersion: 'deterministic/1', promptVersion: 'none/1',
        }, nextHandoffs: [] }, artifacts: [{ artifactId: 'product-profile', entityId: 'product-1',
          artifactType: 'product-profile', schemaVersion: 'product-profile/1', version: 'profile/1',
          fingerprint: 'b'.repeat(64), canonicalJson: { productId: 'product-1' },
          evidenceIds: ['evidence-1'] }], domainMutations: [], evidenceProjections: [evidence()] }) }
  }

  function evidence() {
    return { id: 'evidence-1', tenantId, referenceKind: 'knowledge_evidence' as const,
      sourceType: 'tenant_document' as const, sourceId: 'source-1', claim: 'Grounded claim.',
      capturedAt: NOW.toISOString(), confidence: 0.9 }
  }
})
