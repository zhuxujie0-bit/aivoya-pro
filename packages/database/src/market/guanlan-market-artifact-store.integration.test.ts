import { randomUUID } from 'node:crypto'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { AgentEvidenceRef } from '@aivoya/contracts'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'
import { computeAgentCanonicalFingerprint } from '@aivoya/contracts'
import { AgentRunStore, computeAgentArtifactFingerprint } from '../agents/agent-run-store.js'
import {
  GuanlanMarketArtifactStore,
  type GuanlanEvidenceProducerIdentity,
} from './guanlan-market-artifact-store.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333'
const PROFILE_ID = '88888888-8888-4888-8888-888888888888'
const RUN_ID = '66666666-6666-4666-8666-666666666666'
const SKILL_RUN_ID = '77777777-7777-4777-8777-777777777777'

const evidence: AgentEvidenceRef = {
  id: 'market-evidence-1',
  tenantId: TENANT_ID,
  referenceKind: 'canonical_external',
  sourceType: 'public_web',
  sourceId: 'sanitized-industrial-report',
  claim: 'Industrial filtration replacement demand is stable.',
  capturedAt: '2026-08-12T08:00:00.000Z',
  confidence: 0.8,
}

describe('GuanlanMarketArtifactStore PostgreSQL 16', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  let app: DatabaseClient
  let fixture: Postgres16Fixture
  const store = new GuanlanMarketArtifactStore()
  const runs = new AgentRunStore()

  beforeAll(() => {
    fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
    app = createDatabaseClient(fixture.urls.app)
  })

  afterEach(async () => restoreSystemActor(admin))

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect(), app.$disconnect()]))

  beforeEach(async () => {
    await admin.$executeRawUnsafe('TRUNCATE TABLE tenants, users CASCADE')
    await admin.user.create({ data: { id: ACTOR_ID, emailNormalized: 'worker@example.test', displayName: 'Worker' } })
    await admin.tenant.create({ data: { id: TENANT_ID, slug: 'guanlan-test', name: 'Guanlan Test', createdById: ACTOR_ID } })
    await admin.membership.create({ data: { tenantId: TENANT_ID, userId: ACTOR_ID } })
    await admin.product.create({ data: { id: PRODUCT_ID, tenantId: TENANT_ID, name: 'Industrial filter', createdById: ACTOR_ID, updatedById: ACTOR_ID } })
    await admin.productQualificationProfile.create({ data: { id: '99999999-9999-4999-8999-999999999999', tenantId: TENANT_ID, productId: PRODUCT_ID, currentVersionNumber: 1, createdById: ACTOR_ID, updatedById: ACTOR_ID } })
    await admin.productQualificationProfileVersion.create({ data: { id: PROFILE_ID, tenantId: TENANT_ID, profileId: '99999999-9999-4999-8999-999999999999', productId: PRODUCT_ID, versionNumber: 1, profileVersion: 'profile/2', profileFingerprint: 'a'.repeat(64), semanticFingerprint: 'b'.repeat(64), schemaVersion: 'product-qualification-profile-v2-2/1', effectiveAt: new Date('2026-08-01T00:00:00.000Z'), evidenceRefs: [], unstructuredEvidenceRefs: [], createdById: ACTOR_ID } })
    await admin.backgroundJob.create({ data: { id: '55555555-5555-4555-8555-555555555555', tenantId: TENANT_ID, type: 'agent', businessKey: 'guanlan-store', status: 'RUNNING', generation: 1, resourceVersion: 1, requestedById: ACTOR_ID, requestId: 'req', input: {}, attemptCount: 1, startedAt: new Date('2026-08-14T09:00:00.000Z') } })
    await admin.agentRun.create({ data: { id: RUN_ID, tenantId: TENANT_ID, actorId: ACTOR_ID, agentId: 'guanlan', contractVersion: '1', schemaVersion: '1', idempotencyScope: 'test', idempotencyKeyHash: 'e'.repeat(64), requestHash: 'f'.repeat(64), inputFingerprint: '1'.repeat(64), safeInputSnapshot: {}, productProfileVersion: 'profile/2', productProfileFingerprint: 'a'.repeat(64), status: 'running', asOf: new Date('2026-08-14T09:00:00.000Z'), requestId: 'req', backgroundJobId: '55555555-5555-4555-8555-555555555555' } })
    await admin.agentSkillRun.create({ data: { id: SKILL_RUN_ID, tenantId: TENANT_ID, agentRunId: RUN_ID, skillId: 'guanlan/research-target-market', skillVersion: '1', inputFingerprint: '2'.repeat(64), safeInputSnapshot: {}, attempt: 1, status: 'running', startedAt: new Date('2026-08-14T09:00:00.000Z') } })
  })

  it('appends independent evidence and one immutable market brief with exact lineage', async () => {
    const nativeContent = {
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      version: 'market-brief/2.0.0',
      schemaVersion: 'market-brief/v1',
      productProfileVersion: 'profile/2',
      productProfileFingerprint: 'a'.repeat(64),
    }
    const nativeFingerprint = computeAgentCanonicalFingerprint(nativeContent)
    const canonicalJson = { ...nativeContent, fingerprint: nativeFingerprint }
    const result = await worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${'guanlan-store-red'}, true)`
      const evidenceRow = await store.appendEvidence(tx, { evidence })
      const brief = await store.appendMarketBrief(tx, {
        tenantId: TENANT_ID,
        productId: PRODUCT_ID,
        profileVersionId: PROFILE_ID,
        agentRunId: RUN_ID,
        agentSkillRunId: SKILL_RUN_ID,
        briefVersion: 'market-brief/2.0.0',
        schemaVersion: 'market-brief/v1',
        nativeFingerprint,
        contentFingerprint: computeAgentCanonicalFingerprint(canonicalJson),
        canonicalJson,
        evidenceLineage: [{ evidenceRowId: evidenceRow.id, evidenceId: evidence.id, evidenceFingerprint: evidenceRow.evidenceFingerprint }],
      })
      return { evidenceRow, brief }
    })

    expect(result.evidenceRow.evidence).toEqual(evidence)
    expect(result.brief.replayed).toBe(false)
    expect(result.brief.row.profileVersionId).toBe(PROFILE_ID)
    await expect(admin.guanlanMarketBriefVersion.update({ where: { id: result.brief.row.id }, data: { canonicalJson: {} } })).rejects.toThrow()
  })

  it('converges an exact replay and rejects changed canonical evidence', async () => {
    const exact = await worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${'replay'}, true)`
      const first = await store.appendEvidence(tx, { evidence })
      const replay = await store.appendEvidence(tx, { evidence })
      return { first, replay }
    })
    expect(exact.replay.id).toBe(exact.first.id)
    await expect(worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${'conflict'}, true)`
      return store.appendEvidence(tx, { evidence: { ...evidence, claim: 'changed claim' } })
    })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_CONFLICT' })
  })

  it('serializes concurrent identical evidence and permits only one changed winner', async () => {
    const append = (value: AgentEvidenceRef, requestId: string) => worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${requestId}, true)`
      return store.appendEvidence(tx, { evidence: value })
    })
    const identical = await Promise.all([append(evidence, 'concurrent-a'), append(evidence, 'concurrent-b')])
    expect(new Set(identical.map((row) => row.id)).size).toBe(1)
    expect(await admin.guanlanMarketEvidence.count({ where: { tenantId: TENANT_ID, evidenceId: evidence.id } })).toBe(1)

    const changedId = 'concurrent-changed'
    const contenders = await Promise.allSettled([
      append({ ...evidence, id: changedId, claim: 'shape A' }, 'changed-a'),
      append({ ...evidence, id: changedId, claim: 'shape B' }, 'changed-b'),
    ])
    expect(contenders.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(contenders.filter((result) => result.status === 'rejected')).toHaveLength(1)
  })

  it('keeps PUBLIC closed, app read-only, worker append-only and FORCE RLS enabled', async () => {
    const acl = await admin.$queryRaw<Array<Record<string, boolean> & { tableName: string }>>`
      SELECT
        names.table_name AS "tableName",
        EXISTS (
          SELECT 1 FROM information_schema.role_table_grants
          WHERE grantee = 'PUBLIC' AND table_name = names.table_name AND privilege_type = 'SELECT'
        ) AS "publicSelect",
        has_table_privilege('aivoya_app', names.table_name, 'SELECT') AS "appSelect",
        has_table_privilege('aivoya_app', names.table_name, 'INSERT') AS "appInsert",
        has_table_privilege('aivoya_worker', names.table_name, 'SELECT') AS "workerSelect",
        has_table_privilege('aivoya_worker', names.table_name, 'INSERT') AS "workerInsert",
        has_table_privilege('aivoya_worker', names.table_name, 'UPDATE') AS "workerUpdate",
        has_table_privilege('aivoya_worker', names.table_name, 'DELETE') AS "workerDelete"
      FROM (VALUES
        ('guanlan_market_evidence'),
        ('guanlan_market_brief_versions'),
        ('guanlan_buyer_search_strategy_versions')
      ) AS names(table_name)
      ORDER BY names.table_name
    `
    expect(acl).toHaveLength(3)
    for (const row of acl) expect(row).toMatchObject({ publicSelect: false, appSelect: true, appInsert: false, workerSelect: true, workerInsert: true, workerUpdate: false, workerDelete: false })
    const tables = await admin.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('guanlan_market_evidence', 'guanlan_market_brief_versions', 'guanlan_buyer_search_strategy_versions')
      ORDER BY relname
    `
    expect(tables).toHaveLength(3)
    expect(tables.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true)
  })

  it('hides foreign-tenant rows under the worker tenant GUC', async () => {
    const foreignActor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const foreignTenant = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const foreignEvidence = { ...evidence, id: 'foreign-market-evidence', tenantId: foreignTenant }
    await admin.user.create({ data: { id: foreignActor, emailNormalized: 'foreign@example.test', displayName: 'Foreign' } })
    await admin.tenant.create({ data: { id: foreignTenant, slug: 'foreign-tenant', name: 'Foreign', createdById: foreignActor } })
    await admin.guanlanMarketEvidence.create({ data: {
      tenantId: foreignTenant,
      evidenceId: foreignEvidence.id,
      evidenceFingerprint: computeAgentCanonicalFingerprint(foreignEvidence),
      canonicalJson: foreignEvidence,
      sourceIdentity: { referenceKind: foreignEvidence.referenceKind, sourceType: foreignEvidence.sourceType, sourceId: foreignEvidence.sourceId },
    } })
    const visible = await worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${'rls-test'}, true)`
      return tx.guanlanMarketEvidence.count({ where: { evidenceId: foreignEvidence.id } })
    })
    expect(visible).toBe(0)
  })

  it('declares one Prisma-compatible ON UPDATE rule for all fifteen Guanlan foreign keys', async () => {
    const rows = await admin.$queryRaw<Array<{ constraintName: string; updateRule: string; deleteRule: string }>>`
      SELECT constraint_name AS "constraintName", update_rule AS "updateRule", delete_rule AS "deleteRule"
      FROM information_schema.referential_constraints
      WHERE constraint_name LIKE 'guanlan\_%\_fkey'
      ORDER BY constraint_name
    `
    expect(rows.map((row) => row.constraintName)).toEqual([
      'guanlan_market_briefs_product_fkey',
      'guanlan_market_briefs_profile_fkey',
      'guanlan_market_briefs_run_fkey',
      'guanlan_market_briefs_skill_fkey',
      'guanlan_market_briefs_tenant_fkey',
      'guanlan_market_evidence_artifact_fkey',
      'guanlan_market_evidence_run_fkey',
      'guanlan_market_evidence_skill_fkey',
      'guanlan_market_evidence_tenant_fkey',
      'guanlan_strategies_brief_fkey',
      'guanlan_strategies_product_fkey',
      'guanlan_strategies_profile_fkey',
      'guanlan_strategies_run_fkey',
      'guanlan_strategies_skill_fkey',
      'guanlan_strategies_tenant_fkey',
    ])
    for (const row of rows) expect(row).toMatchObject({ updateRule: 'CASCADE', deleteRule: 'RESTRICT' })
  })

  it('denies app role writes and worker writes without the tenant GUC', async () => {
    const denied = {
      tenantId: TENANT_ID,
      evidenceId: 'app-denied-evidence',
      evidenceFingerprint: computeAgentCanonicalFingerprint(evidence),
      canonicalJson: evidence,
      sourceIdentity: { referenceKind: evidence.referenceKind, sourceType: evidence.sourceType, sourceId: evidence.sourceId },
    }
    await expect(app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${'app-write-denial'}, true)`
      return tx.guanlanMarketEvidence.create({ data: denied })
    })).rejects.toThrow()
    await expect(worker.guanlanMarketEvidence.create({ data: { ...denied, evidenceId: 'worker-no-guc-evidence' } }))
      .rejects.toThrow()
  })

  describe('producer-bound evidence lineage', () => {
    it('accepts evidence carried by the exact final artifact of a completed producer and converges exact duplicates', async () => {
      const unbound: AgentEvidenceRef = { ...evidence, id: 'market-evidence-unbound' }
      const producer = await seedProducerArtifact({ refs: [evidence, unbound] })
      const appended = await worker.$transaction(async (tx) => {
        await setContext(tx, 'producer-accept')
        const first = await store.appendEvidence(tx, { evidence, producer })
        const replay = await store.appendEvidence(tx, { evidence, producer })
        return { first, replay }
      })
      expect(appended.replay.id).toBe(appended.first.id)
      expect(await admin.guanlanMarketEvidence.count({ where: { tenantId: TENANT_ID, evidenceId: evidence.id } })).toBe(1)
      // A changed claim is not in the producer closure, so it fails closed before replay.
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, 'producer-changed')
        return store.appendEvidence(tx, { evidence: { ...evidence, claim: 'changed claim' }, producer })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
      // An existing unbound tuple may not be rebound to a producer lineage.
      await worker.$transaction(async (tx) => {
        await setContext(tx, 'producer-unbound')
        await store.appendEvidence(tx, { evidence: unbound })
      })
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, 'producer-rebind')
        return store.appendEvidence(tx, { evidence: unbound, producer })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_CONFLICT' })
    })

    it('rejects an arbitrary claim that borrows a real producer triple', async () => {
      const producer = await seedProducerArtifact({ refs: [evidence] })
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, 'borrowed-id')
        return store.appendEvidence(tx, { evidence: { ...evidence, id: 'borrowed-evidence-id' }, producer })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, 'borrowed-claim')
        return store.appendEvidence(tx, { evidence: { ...evidence, claim: 'arbitrary borrowed claim' }, producer })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
      expect(await admin.guanlanMarketEvidence.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    })

    it.each(['needs_review', 'stopped', 'failed'] as const)('rejects evidence whose producer run is %s', async (terminal) => {
      const producer = await seedProducerArtifact({ refs: [evidence], terminal })
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, `producer-${terminal}`)
        return store.appendEvidence(tx, { evidence, producer })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
      expect(await admin.guanlanMarketEvidence.count({ where: { tenantId: TENANT_ID, evidenceId: evidence.id } })).toBe(0)
    })

    it('rejects evidence bound to a draft producer artifact', async () => {
      const producer = await seedProducerArtifact({ refs: [evidence], artifactStatus: 'draft' })
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, 'producer-draft')
        return store.appendEvidence(tx, { evidence, producer })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
    })

    it('rejects a declared producer whose fingerprints drift from the persisted artifact', async () => {
      const producer = await seedProducerArtifact({ refs: [evidence] })
      await expect(worker.$transaction(async (tx) => {
        await setContext(tx, 'producer-drifted')
        return store.appendEvidence(tx, { evidence, producer: { ...producer, contentFingerprint: '0'.repeat(64) } })
      })).rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
    })
  })

  async function setContext(tx: Prisma.TransactionClient, requestId: string): Promise<void> {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${requestId}, true)`
  }

  async function seedProducerArtifact(options: {
    refs: readonly AgentEvidenceRef[]
    terminal?: 'completed' | 'needs_review' | 'stopped' | 'failed'
    artifactStatus?: string
  }): Promise<GuanlanEvidenceProducerIdentity> {
    const canonicalJson = { kind: 'producer-research-notes', evidenceIds: options.refs.map((ref) => ref.id) }
    const terminal = options.terminal ?? 'completed'
    const context = { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: 'req' }
    const artifactId = randomUUID()
    await worker.$transaction(async (tx) => {
      await setContext(tx, context.requestId)
      await runs.appendArtifact(tx, context, {
        artifactId,
        agentRunId: RUN_ID,
        skillRunId: SKILL_RUN_ID,
        artifactKey: 'guanlan-producer-research-notes',
        artifactType: 'market_research_notes',
        artifactVersion: 'notes/1',
        schemaVersion: 'market-research-notes/v1',
        status: options.artifactStatus ?? 'final',
        canonicalJson,
        nativeFingerprint: computeAgentCanonicalFingerprint(canonicalJson),
        evidenceRefs: [...options.refs],
      })
      await runs.finishSkillRun(tx, context, {
        agentRunId: RUN_ID,
        skillRunId: SKILL_RUN_ID,
        result: {
          status: terminal,
          skillId: 'guanlan/research-target-market',
          data: { kind: 'producer_seed' },
          evidenceRefs: terminal === 'failed' ? [] : [...options.refs],
          ...(terminal === 'failed' ? { error: { code: 'SEED_FAILED', message: 'seeded failure', retryable: false } } : {}),
          telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'seed/1', promptVersion: 'seed/1' },
          nextHandoffs: [],
        },
        completedAt: '2026-08-14T09:00:01.000Z',
      })
      await runs.finishRun(tx, context, { agentRunId: RUN_ID, status: terminal, completedAt: '2026-08-14T09:00:01.000Z' })
    })
    return {
      artifactRowId: artifactId,
      agentRunId: RUN_ID,
      agentSkillRunId: SKILL_RUN_ID,
      artifactKey: 'guanlan-producer-research-notes',
      artifactType: 'market_research_notes',
      artifactVersion: 'notes/1',
      schemaVersion: 'market-research-notes/v1',
      nativeFingerprint: computeAgentCanonicalFingerprint(canonicalJson),
      contentFingerprint: computeAgentArtifactFingerprint(canonicalJson),
    }
  }
})

async function restoreSystemActor(admin: DatabaseClient): Promise<void> {
  await admin.user.upsert({
    where: { id: '00000000-0000-4000-8000-000000000000' },
    update: {},
    create: {
      id: '00000000-0000-4000-8000-000000000000',
      emailNormalized: 'system@internal.aivoya.invalid',
      displayName: 'Aivoya System',
    },
  })
}
