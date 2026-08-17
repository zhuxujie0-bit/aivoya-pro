import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type Prisma } from '../index.js'
import { getPostgres16Fixture } from '../testing/index.js'
import {
  AgentWorkflowExecutionStore,
  type AgentWorkflowExecutionContext,
  type AgentWorkflowExecutionDraft,
} from './agent-workflow-execution-store.js'

const AGENT_ID = 'xiwei'
const NOW = new Date('2026-08-14T04:00:00.000Z')

describe('AgentWorkflowExecutionStore PostgreSQL persistence', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const worker = createDatabaseClient(fixture.urls.worker)
  const app = createDatabaseClient(fixture.urls.app)
  const store = new AgentWorkflowExecutionStore()
  let actorId: string
  let tenantA: string
  let tenantB: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `workflow-execution-${randomUUID()}@aivoya.local`,
      displayName: 'Workflow execution actor',
    } })
    actorId = actor.id
    tenantA = (await admin.tenant.create({ data: {
      slug: `workflow-execution-a-${randomUUID()}`,
      name: 'Workflow execution tenant A',
      createdById: actor.id,
    } })).id
    tenantB = (await admin.tenant.create({ data: {
      slug: `workflow-execution-b-${randomUUID()}`,
      name: 'Workflow execution tenant B',
      createdById: actor.id,
    } })).id
    await admin.membership.createMany({ data: [
      { tenantId: tenantA, userId: actor.id },
      { tenantId: tenantB, userId: actor.id },
    ] })
  })

  afterAll(async () => Promise.all([
    admin.$disconnect(), worker.$disconnect(), app.$disconnect(),
  ]))

  it('replays an identical Owner Run request and rejects any changed authoritative input', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const draft = workflowDraft(owner)

    const first = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx, context, draft,
    ))
    const replay = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx,
      context,
      { ...draft, executionId: randomUUID(), runAttemptId: randomUUID() },
    ))

    expect(first).toMatchObject({ replayed: false, attemptReplayed: false })
    expect(replay).toMatchObject({
      replayed: true,
      attemptReplayed: true,
      executionId: first.executionId,
      runAttemptId: first.runAttemptId,
    })
    await expect(transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx,
      context,
      {
        ...draft,
        executionId: randomUUID(),
        runAttemptId: randomUUID(),
        productProfileFingerprint: 'b'.repeat(64),
      },
    ))).rejects.toMatchObject({ code: 'AGENT_WORKFLOW_EXECUTION_CONFLICT' })
    await expect(transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx,
      context,
      {
        ...draft,
        executionId: randomUUID(),
        runAttemptId: randomUUID(),
        asOf: new Date(draft.asOf.getTime() + 1),
      },
    ))).rejects.toMatchObject({ code: 'AGENT_WORKFLOW_EXECUTION_CONFLICT' })
  })

  it('binds Tenant, Agent, Owner Run and the current Background Job claim coordinates', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)

    await expect(transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx,
      context,
      { ...workflowDraft(owner), jobAttemptNumber: owner.jobAttemptNumber + 1 },
    ))).rejects.toMatchObject({ code: 'AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH' })

    await admin.backgroundJob.update({
      where: { id: owner.backgroundJobId },
      data: { attemptCount: owner.jobAttemptNumber + 1 },
    })
    await expect(transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx,
      context,
      workflowDraft(owner),
    ))).rejects.toMatchObject({ code: 'AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH' })
    await admin.backgroundJob.update({
      where: { id: owner.backgroundJobId },
      data: { attemptCount: owner.jobAttemptNumber },
    })

    const tenantBContext = executionContext(tenantB, actorId, owner.requestId)
    await expect(transaction(worker, tenantBContext, (tx) => store.startOrReplayWorkflow(
      tx,
      tenantBContext,
      workflowDraft(owner),
    ))).rejects.toMatchObject({ code: 'AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH' })

    const wrongAgentContext = { ...context, agentId: 'guanlan' }
    await expect(transaction(worker, wrongAgentContext, (tx) => store.startOrReplayWorkflow(
      tx,
      wrongAgentContext,
      workflowDraft(owner),
    ))).rejects.toMatchObject({ code: 'AGENT_WORKFLOW_RUN_ATTEMPT_MISMATCH' })
  })

  it('creates claim history before settlement and later joins the terminal JobAttempt by coordinates', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)

    const created = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx, context, workflowDraft(owner),
    ))
    expect(await admin.jobAttempt.count({ where: {
      tenantId: tenantA,
      backgroundJobId: owner.backgroundJobId,
      generation: owner.jobGeneration,
      attemptNumber: owner.jobAttemptNumber,
    } })).toBe(0)
    const beforeSettlement = await admin.agentWorkflowExecution.findUniqueOrThrow({
      where: { id: created.executionId },
    })

    const settlement = await admin.jobAttempt.create({ data: {
      id: randomUUID(),
      tenantId: tenantA,
      backgroundJobId: owner.backgroundJobId,
      generation: owner.jobGeneration,
      attemptNumber: owner.jobAttemptNumber,
      workerId: 'settlement-worker',
      startedAt: NOW,
      finishedAt: new Date(NOW.getTime() + 1_000),
      outcome: 'SUCCEEDED',
      durationMs: 1_000,
    } })
    const joined = await admin.$queryRaw<Array<{ runAttemptId: string, settlementId: string }>>`
      SELECT execution_attempt.id AS "runAttemptId", settlement.id AS "settlementId"
      FROM agent_workflow_run_attempts execution_attempt
      JOIN job_attempts settlement
        ON settlement.tenant_id = execution_attempt.tenant_id
        AND settlement.background_job_id = execution_attempt.background_job_id
        AND settlement.generation = execution_attempt.job_generation
        AND settlement.attempt_number = execution_attempt.job_attempt_number
      WHERE execution_attempt.id = ${created.runAttemptId}::uuid
    `
    const afterSettlement = await admin.agentWorkflowExecution.findUniqueOrThrow({
      where: { id: created.executionId },
    })

    expect(joined).toEqual([{ runAttemptId: created.runAttemptId, settlementId: settlement.id }])
    expect(afterSettlement).toEqual(beforeSettlement)
  })

  it('serializes concurrent exact replay into one Workflow and one Run attempt', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const draft = workflowDraft(owner)

    const results = await Promise.all(Array.from({ length: 8 }, () => (
      transaction(worker, context, (tx) => store.startOrReplayWorkflow(tx, context, {
        ...draft,
        executionId: randomUUID(),
        runAttemptId: randomUUID(),
      }))
    )))

    expect(new Set(results.map((result) => result.executionId))).toHaveProperty('size', 1)
    expect(new Set(results.map((result) => result.runAttemptId))).toHaveProperty('size', 1)
    expect(results.filter((result) => !result.replayed)).toHaveLength(1)
  })

  it('rejects Skill and Artifact writes after the Owner Run becomes terminal', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const workflow = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx, context, workflowDraft(owner),
    ))

    await admin.agentRun.update({
      where: { id: owner.agentRunId },
      data: {
        status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: new Date(NOW.getTime() + 1_000),
      },
    })

    await expect(transaction(worker, context, (tx) => store.startOrReplaySkill(
      tx,
      context,
      skillDraft(workflow),
    ))).rejects.toThrow(/owner.*terminal|OWNER_RUN_TERMINAL/iu)

    const artifactOwner = await seedOwnerRun(tenantA)
    const artifactContext = executionContext(tenantA, actorId, artifactOwner.requestId)
    const artifactWorkflow = await transaction(worker, artifactContext, (tx) => (
      store.startOrReplayWorkflow(tx, artifactContext, workflowDraft(artifactOwner))
    ))
    const skill = await transaction(worker, artifactContext, (tx) => store.startOrReplaySkill(
      tx, artifactContext, skillDraft(artifactWorkflow),
    ))
    await admin.agentRun.update({
      where: { id: artifactOwner.agentRunId },
      data: {
        status: 'SUCCEEDED', businessOutcome: 'SUCCESS', finishedAt: new Date(NOW.getTime() + 1_000),
      },
    })
    await expect(transaction(worker, artifactContext, (tx) => store.appendArtifact(
      tx, artifactContext, artifact(skill, artifactWorkflow),
    ))).rejects.toThrow(/owner.*terminal|OWNER_RUN_TERMINAL/iu)
  })

  it('rejects a Skill parent self-loop at the database boundary', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const workflow = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx, context, workflowDraft(owner),
    ))
    const skillExecutionId = randomUUID()

    await expect(transaction(worker, context, (tx) => store.startOrReplaySkill(tx, context, {
      ...skillDraft(workflow),
      skillExecutionId,
      parentSkillExecutionId: skillExecutionId,
    }))).rejects.toThrow(/self|parent/iu)
  })

  it('persists an immutable primary receipt and its exact evidence closure', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const workflow = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx, context, workflowDraft(owner),
    ))
    const skill = await transaction(worker, context, (tx) => store.startOrReplaySkill(
      tx, context, skillDraft(workflow),
    ))
    const artifactDraft = artifact(skill, workflow)

    const first = await transaction(worker, context, (tx) => store.appendArtifact(
      tx, context, artifactDraft,
    ))
    const replay = await transaction(worker, context, (tx) => store.appendArtifact(
      tx, context, { ...artifactDraft, artifactId: randomUUID() },
    ))

    expect(first.replayed).toBe(false)
    expect(replay).toEqual({ replayed: true, artifactId: first.artifactId })
    await expect(transaction(worker, context, (tx) => store.appendArtifact(
      tx,
      context,
      { ...artifactDraft, artifactId: randomUUID(), canonicalJson: { changed: true } },
    ))).rejects.toMatchObject({ code: 'AGENT_EXECUTION_ARTIFACT_CONFLICT' })
    for (const changed of [
      { artifactType: 'changed-type' },
      { status: 'changed-status' },
      { schemaVersion: 'changed-schema/2' },
      { nativeFingerprint: 'changed-native-fingerprint' },
    ]) {
      await expect(transaction(worker, context, (tx) => store.appendArtifact(
        tx,
        context,
        { ...artifactDraft, ...changed, artifactId: randomUUID() },
      ))).rejects.toMatchObject({ code: 'AGENT_EXECUTION_ARTIFACT_CONFLICT' })
    }

    await expect(admin.agentExecutionArtifact.update({
      where: { id: first.artifactId }, data: { status: 'tampered' },
    })).rejects.toThrow(/append-only/iu)

    await transaction(worker, context, async (tx) => {
      await store.finishSkill(tx, context, {
        workflowExecutionId: workflow.executionId,
        skillExecutionId: skill.skillExecutionId,
        status: 'completed',
        primaryArtifactId: first.artifactId,
        completedAt: new Date(NOW.getTime() + 500),
      })
      await store.finishWorkflow(tx, context, {
        workflowExecutionId: workflow.executionId,
        status: 'completed',
        completedAt: new Date(NOW.getTime() + 600),
      })
    })

    await expect(transaction(worker, context, (tx) => store.appendArtifact(
      tx, context, { ...artifactDraft, artifactId: randomUUID(), artifactVersion: '2' },
    ))).rejects.toThrow(/workflow.*terminal|WORKFLOW_TERMINAL/iu)
  })

  it('rolls back Workflow, Skill and Artifact rows when Evidence persistence fails', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const executionId = randomUUID()

    await expect(transaction(worker, context, async (tx) => {
      const workflow = await store.startOrReplayWorkflow(tx, context, {
        ...workflowDraft(owner), executionId,
      })
      const skill = await store.startOrReplaySkill(tx, context, skillDraft(workflow))
      await store.appendArtifact(tx, context, {
        ...artifact(skill, workflow),
        evidenceRefs: [{ ...evidence(), confidence: 2 }],
      })
    })).rejects.toThrow()

    expect(await admin.agentWorkflowExecution.count({ where: { id: executionId } })).toBe(0)
    expect(await admin.agentSkillExecution.count({ where: { workflowExecutionId: executionId } })).toBe(0)
    expect(await admin.agentExecutionArtifact.count({ where: { workflowExecutionId: executionId } })).toBe(0)
  })

  it('enforces Agent-private RLS and denies application writes', async () => {
    const owner = await seedOwnerRun(tenantA)
    const context = executionContext(tenantA, actorId, owner.requestId)
    const created = await transaction(worker, context, (tx) => store.startOrReplayWorkflow(
      tx, context, workflowDraft(owner),
    ))

    const otherAgentRows = await transaction(worker, { ...context, agentId: 'guanlan' }, (tx) => (
      tx.agentWorkflowExecution.findMany({ where: { id: created.executionId } })
    ))
    const otherTenantRows = await transaction(worker, executionContext(tenantB, actorId, owner.requestId), (tx) => (
      tx.agentWorkflowExecution.findMany({ where: { id: created.executionId } })
    ))
    expect(otherAgentRows).toEqual([])
    expect(otherTenantRows).toEqual([])

    const forgedActor = await admin.user.create({ data: {
      emailNormalized: `forged-workflow-${randomUUID()}@aivoya.local`,
      displayName: 'Forged workflow actor',
    } })
    await admin.membership.create({ data: { tenantId: tenantA, userId: forgedActor.id } })
    const forgedRequestId = randomUUID()
    const forgedJob = await admin.backgroundJob.create({ data: {
      tenantId: tenantA,
      type: 'agent.portable.v1',
      businessKey: `forged:${randomUUID()}`,
      requestedById: forgedActor.id,
      requestId: forgedRequestId,
      input: {},
    } })
    await expect(transaction(worker, context, (tx) => tx.agentWorkflowExecution.create({ data: {
      id: randomUUID(),
      tenantId: tenantA,
      agentId: AGENT_ID,
      actorId: forgedActor.id,
      idempotencyScope: 'forged-trusted-context',
      idempotencyKeyHash: '1'.repeat(64),
      requestHash: '2'.repeat(64),
      inputFingerprint: '3'.repeat(64),
      safeInputSnapshot: {},
      contractVersion: '1',
      schemaVersion: '1',
      productProfileVersion: '1',
      productProfileFingerprint: '4'.repeat(64),
      asOf: NOW,
      requestId: forgedRequestId,
      backgroundJobId: forgedJob.id,
      status: 'running',
    } }))).rejects.toThrow(/WORKFLOW_INSERT_SCOPE_MISMATCH/u)

    await expect(transaction(worker, context, (tx) => tx.agentWorkflowExecution.create({ data: {
      id: randomUUID(),
      tenantId: tenantA,
      agentId: AGENT_ID,
      actorId: randomUUID(),
      idempotencyScope: 'forged-provenance',
      idempotencyKeyHash: 'a'.repeat(64),
      requestHash: 'b'.repeat(64),
      inputFingerprint: 'c'.repeat(64),
      safeInputSnapshot: {},
      contractVersion: '1',
      schemaVersion: '1',
      productProfileVersion: '1',
      productProfileFingerprint: 'd'.repeat(64),
      asOf: NOW,
      requestId: context.requestId,
      backgroundJobId: owner.backgroundJobId,
      status: 'running',
    } }))).rejects.toThrow(/WORKFLOW_(?:INSERT_SCOPE|PROVENANCE)_MISMATCH/u)

    await expect(transaction(app, context, (tx) => tx.agentWorkflowExecution.create({ data: {
      id: randomUUID(),
      tenantId: tenantA,
      agentId: AGENT_ID,
      actorId,
      idempotencyScope: 'app-write-denied',
      idempotencyKeyHash: 'a'.repeat(64),
      requestHash: 'b'.repeat(64),
      inputFingerprint: 'c'.repeat(64),
      safeInputSnapshot: {},
      contractVersion: '1',
      schemaVersion: '1',
      productProfileVersion: '1',
      productProfileFingerprint: 'd'.repeat(64),
      asOf: NOW,
      requestId: context.requestId,
      backgroundJobId: owner.backgroundJobId,
      status: 'running',
    } }))).rejects.toThrow(/permission denied/iu)
  })

  async function seedOwnerRun(tenantId: string) {
    const backgroundJobId = randomUUID()
    const jobGeneration = 1
    const jobAttemptNumber = 2
    const agentRunId = randomUUID()
    const requestId = randomUUID()
    await admin.backgroundJob.create({ data: {
      id: backgroundJobId,
      tenantId,
      type: 'agent.portable.v1',
      businessKey: `agent:${randomUUID()}`,
      status: 'RUNNING',
      generation: jobGeneration,
      attemptCount: jobAttemptNumber,
      requestedById: actorId,
      requestId,
      input: {},
      startedAt: NOW,
    } })
    await admin.agentRun.create({ data: {
      id: agentRunId,
      tenantId,
      agentId: AGENT_ID,
      actorKind: 'LONG_LIVED',
      runKey: `job:${backgroundJobId}:${jobGeneration}:${jobAttemptNumber}`,
      chainId: randomUUID(),
      jobId: backgroundJobId,
      jobGeneration,
      jobAttemptNumber,
      goal: 'Execute one provider-neutral portable Skill.',
      profileVersion: 'profile/1',
      profileDigest: 'a'.repeat(64),
      tuningVersion: 'tuning/1',
      runtimeVersion: 'runtime/1',
      startedAt: NOW,
    } })
    return { agentRunId, backgroundJobId, jobGeneration, jobAttemptNumber, requestId }
  }
})

function executionContext(
  tenantId: string,
  actorId: string,
  requestId: string,
): AgentWorkflowExecutionContext {
  return { tenantId, agentId: AGENT_ID, actorId, requestId }
}

function workflowDraft(owner: {
  agentRunId: string
  backgroundJobId: string
  jobGeneration: number
  jobAttemptNumber: number
}): AgentWorkflowExecutionDraft {
  return {
    executionId: randomUUID(),
    runAttemptId: randomUUID(),
    ownerAgentRunId: owner.agentRunId,
    agentId: AGENT_ID,
    idempotencyScope: 'portable:xiwei/build-product-profile:1',
    idempotencyKey: `product-${owner.backgroundJobId}-profile-1`,
    contractVersion: 'contract/1',
    schemaVersion: 'schema/1',
    productProfileVersion: 'profile/1',
    productProfileFingerprint: 'a'.repeat(64),
    asOf: NOW,
    safeInputSnapshot: {
      productId: 'product-42',
      backgroundJobId: owner.backgroundJobId,
      asOf: NOW.toISOString(),
    },
    backgroundJobId: owner.backgroundJobId,
    jobGeneration: owner.jobGeneration,
    jobAttemptNumber: owner.jobAttemptNumber,
    startedAt: NOW,
  }
}

function skillDraft(workflow: { executionId: string, runAttemptId: string }) {
  return {
    skillExecutionId: randomUUID(),
    workflowExecutionId: workflow.executionId,
    workflowRunAttemptId: workflow.runAttemptId,
    skillId: 'xiwei/build-product-profile',
    skillVersion: 'skill/1',
    attempt: 1,
    safeInputSnapshot: { productId: 'product-42' },
    startedAt: NOW,
  }
}

function artifact(
  skill: { skillExecutionId: string },
  workflow: { executionId: string, runAttemptId: string },
) {
  return {
    artifactId: randomUUID(),
    workflowExecutionId: workflow.executionId,
    workflowRunAttemptId: workflow.runAttemptId,
    skillExecutionId: skill.skillExecutionId,
    artifactKey: 'product-profile',
    artifactType: 'product-profile',
    artifactVersion: '1',
    schemaVersion: 'product-profile/1',
    status: 'final',
    canonicalJson: { productId: 'product-42', status: 'completed' },
    evidenceRefs: [evidence()],
  }
}

function evidence() {
  return {
    evidenceId: 'evidence-1',
    referenceKind: 'tenant_document',
    sourceType: 'tenant_document',
    sourceId: 'source-1',
    claim: 'The tenant document supports this product fact.',
    capturedAt: NOW,
    confidence: 0.9,
    critical: true,
  }
}

function transaction<T>(
  client: ReturnType<typeof createDatabaseClient>,
  context: AgentWorkflowExecutionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.agent_id', ${context.agentId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
    return callback(tx)
  })
}
