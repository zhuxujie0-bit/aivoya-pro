import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  FileCaseReader,
  expectPortableDatabaseParity,
  portableArtifactStorageId,
  type PortableAgentModule,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import {
  createProductQualificationProfile,
  createXiweiPortableModule,
  type ProductQualificationEvidenceDescriptor,
  type ProductQualificationProfile,
} from '@aivoya/buyer-qualification'
import type { AgentEvidenceRef, AgentSkillInput } from '@aivoya/contracts'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import {
  PRODUCT_QUALIFICATION_PROFILE_SCHEMA_VERSION,
  ProductQualificationProfileStore,
  serializeProductQualificationProfileAssertions,
} from '../qualification/product-qualification-profile-store.js'
import { ProductQualificationProfileIngestionService } from '../qualification/product-qualification-profile-ingestion.service.js'
import { AgentRunStore, computeAgentArtifactFingerprint } from './agent-run-store.js'
import {
  XiweiProfileRuntime,
  createXiweiExtractionSnapshot,
  xiweiArtifactStorageId,
  type XiweiExtractionSnapshotPort,
} from './xiwei-profile-runtime.js'

const FIXTURES_ROOT = fileURLToPath(
  new URL('../../../buyer-qualification/test/fixtures/xiwei-portable', import.meta.url),
)

// Golden portable-case identities (Task 5A fixed UUIDs, reused byte-exactly).
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333'
const PRODUCT_FILE_ID = '44444444-4444-4444-8444-444444444444'
const PARSE_JOB_ID = '55555555-5555-4555-8555-555555555555'
const VERSION_1 = '88888888-8888-4888-8888-888888888881'
const VERSION_2 = '88888888-8888-4888-8888-888888888882'
const VERSION_3 = '88888888-8888-4888-8888-888888888883'
const VERSION_4 = '88888888-8888-4888-8888-888888888884'
const VERSION_5 = '88888888-8888-4888-8888-888888888885'
const EVIDENCE_1 = 'e1000000-0000-4000-8000-000000000001'
const EVIDENCE_2 = 'e1000000-0000-4000-8000-000000000002'
const EVIDENCE_3 = 'e1000000-0000-4000-8000-000000000003'
const EVIDENCE_4 = 'e1000000-0000-4000-8000-000000000004'
const EVIDENCE_5 = 'e1000000-0000-4000-8000-000000000005'
const PREDECESSOR_VERSION_ID = '99999999-9999-4999-8999-999999999991'
const PREDECESSOR_FINGERPRINT = '2cb0568b29fb41b10d899ce5acef6ce978f203dd4357834f26f09ed7054116d0'
const PREDECESSOR_SEMANTIC_FINGERPRINT = '3f1ca461c02c4a14279919b2c20707b66d79a0281f90065a3f08b72a1a1b3a10'
const CREATOR_ID = '00000000-0000-4000-8000-00000000c001'

const STARTED_AT = '2026-08-13T09:30:00.000Z'
const COMPLETED_AT = '2026-08-13T09:30:01.000Z'
const CONTRACT_VERSION = 'xiwei-runtime/1'

const EVIDENCE_SEEDS = {
  [EVIDENCE_1]: { claim: 'The datasheet names the product Aurora 5000.', confidence: 95, capturedAt: '2026-08-01T00:00:00.000Z' },
  [EVIDENCE_2]: { claim: 'The datasheet states that OEM service is supported.', confidence: 90, capturedAt: '2026-08-01T00:00:00.000Z' },
  [EVIDENCE_3]: { claim: 'The sales memo lists France and Germany as target markets.', confidence: 85, capturedAt: '2026-08-11T00:00:00.000Z' },
  [EVIDENCE_4]: { claim: 'The 2025 datasheet states an annual capacity of 10000 units.', confidence: 90, capturedAt: '2026-08-11T00:00:00.000Z' },
  [EVIDENCE_5]: { claim: 'The 2026 datasheet states an annual capacity of 12000 units.', confidence: 90, capturedAt: '2026-08-12T00:00:00.000Z' },
} as const

interface GoldenBundleRef {
  readonly artifactId: string
  readonly artifactType: string
  readonly schemaVersion: string
  readonly version: string
  readonly fingerprint: string
}

describe('XiweiProfileRuntime PostgreSQL parity', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  const runs = new AgentRunStore()
  const profiles = new ProductQualificationProfileStore()
  const portableModule = createXiweiPortableModule()
  const producerRefs = new Map<string, {
    artifactRowId: string
    agentRunId: string
    agentSkillRunId: string
    contentFingerprint: string
  }>()

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
  })

  afterAll(async () => {
    await Promise.all([admin.$disconnect(), worker.$disconnect()])
  })

  beforeEach(async () => {
    producerRefs.clear()
    // Golden identities are global primary keys; reset the tenant graph
    // between cases. TRUNCATE bypasses the append-only row triggers by design.
    await admin.$executeRawUnsafe('TRUNCATE TABLE tenants, users CASCADE')
    // The truncate also removes the non-login system actor seeded once at
    // deploy by 20260721090000_identity_tenant_rbac; restore it byte-exactly
    // so later suites sharing this database still see the seeded row.
    await admin.$executeRaw`
      INSERT INTO users (
        id, email_normalized, display_name, status, dev_credential_hash,
        locale, created_at, updated_at, version
      ) VALUES (
        '00000000-0000-4000-8000-000000000000'::uuid,
        'system@internal.aivoya.invalid',
        'Aivoya System',
        'ACTIVE',
        NULL,
        'zh-CN',
        statement_timestamp(),
        statement_timestamp(),
        1
      )
      ON CONFLICT (id) DO NOTHING
    `
    await seedCore()
  })

  // -------------------------------------------------------------------------
  // TDD 1: file completed extract == PostgreSQL completed extract
  // -------------------------------------------------------------------------
  it('extract-completed: file preparation is semantically identical to PostgreSQL preparation', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    const { filePrepared, outcome, run } = await executeCase('extract-completed')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('completed')
    expect(outcome.storage.skillRunReplayed).toBe(false)

    const artifact = outcome.prepared.artifacts[0]!
    const stored = await admin.agentArtifact.findFirstOrThrow({
      where: { tenantId: TENANT_ID, artifactKey: artifact.artifactId },
    })
    expect(stored).toMatchObject({
      id: portableArtifactStorageId({
        tenantId: TENANT_ID,
        agentRunId: run.agentRunId,
        artifactKey: artifact.artifactId,
        artifactVersion: artifact.version,
      }),
      agentRunId: run.agentRunId,
      agentSkillRunId: run.skillRunId,
      artifactType: artifact.artifactType,
      artifactVersion: artifact.version,
      schemaVersion: artifact.schemaVersion,
      nativeFingerprint: artifact.fingerprint,
      status: 'final',
    })
    const evidenceRows = await admin.agentArtifactEvidence.findMany({
      where: { tenantId: TENANT_ID, artifactId: stored.id },
    })
    expect(evidenceRows.map((row) => row.evidenceId).sort()).toEqual([...artifact.evidenceIds].sort())

    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow).toMatchObject({ status: 'completed', agentId: 'xiwei', backgroundJobId: run.claim.jobId })
    const skillRow = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: run.skillRunId } })
    expect(skillRow).toMatchObject({
      status: 'completed',
      skillId: 'xiwei/extract-product-evidence',
      primaryArtifactId: outcome.storage.primaryArtifactId,
    })
  })

  // -------------------------------------------------------------------------
  // TDD 2: file completed build == PostgreSQL completed build + exact profile
  // -------------------------------------------------------------------------
  it('build-completed: parity plus exact canonical profile readback', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const { filePrepared, outcome } = await executeCase('build-completed')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('completed')
    const mutation = outcome.prepared.domainMutations[0]!
    expect(mutation.domainType).toBe('product-qualification-profile')

    const readback = await admin.$transaction((tx) => profiles.getExact(tx, {
      productId: PRODUCT_ID,
      profileVersion: 'profile/2',
    }))
    expect(readback).not.toBeNull()
    expect(readback!.id).toBe(outcome.storage.profileVersionId)
    expect(readback!.id).toBe((mutation.canonicalJson as { profileVersionId: string }).profileVersionId)
    expect((outcome.prepared.result.data.artifact as { artifactId: string }).artifactId)
      .toBe(outcome.prepared.artifacts.find((artifact) => artifact.artifactType === 'product_qualification_profile_ref')!.artifactId)
    expect((outcome.prepared.result.data.artifact as { profileVersionId: string }).profileVersionId)
      .toBe(readback!.id)
    expect(readback!.versionNumber).toBe(1)
    expect(readback!.profile.profileFingerprint).toBe(mutation.fingerprint)
    expect(readback!.semanticFingerprint).toBe(mutation.canonicalJson.semanticFingerprint)
    expect(readback!.effectiveAt).toBe('2026-08-13T10:00:00.000Z')
    expect(readback!.profile.profileFingerprint).toBe(
      (mutation.canonicalJson.profile as { profileFingerprint: string }).profileFingerprint,
    )
    expect(readback!.profile).toEqual((mutation.canonicalJson as {
      profile: Record<string, unknown>
    }).profile)
    const profileArtifact = outcome.prepared.artifacts.find(
      (artifact) => artifact.artifactType === 'product_qualification_profile_ref',
    )!
    expect((profileArtifact.canonicalJson as { profile: Record<string, unknown> }).profile)
      .toEqual(readback!.profile)
    expect((profileArtifact.canonicalJson as { evidence: unknown }).evidence)
      .toEqual((mutation.canonicalJson as { evidence: unknown }).evidence)
    const assertionCount = await admin.productQualificationProfileAssertion.count({
      where: { tenantId: TENANT_ID, profileVersionId: readback!.id },
    })
    expect(assertionCount).toBeGreaterThan(0)
    const knowledgeLinks = await admin.productQualificationProfileAssertionEvidence.findMany({
      where: { tenantId: TENANT_ID, assertion: { profileVersionId: readback!.id }, referenceKind: 'KNOWLEDGE_EVIDENCE' },
    })
    expect(knowledgeLinks.length).toBeGreaterThan(0)
    for (const link of knowledgeLinks) {
      expect([EVIDENCE_1, EVIDENCE_2]).toContain(link.knowledgeEvidenceId)
    }
  })

  // -------------------------------------------------------------------------
  // TDD 3: file completed refresh == PostgreSQL completed refresh + lineage
  // -------------------------------------------------------------------------
  it('refresh-completed: parity plus predecessor lineage', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_3, entryNumber: 3, evidenceIds: [EVIDENCE_3] },
    ])
    await seedPredecessorProfile()
    await seedBundleArtifact('refresh-completed', 'xiwei-evidence-bundle-refresh-1')
    const { filePrepared, outcome } = await executeCase('refresh-completed')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('completed')

    const readback = await admin.$transaction((tx) => profiles.getExact(tx, {
      productId: PRODUCT_ID,
      profileVersion: 'profile/2',
    }))
    expect(readback).not.toBeNull()
    expect(readback!.versionNumber).toBe(2)
    expect(readback!.profile.profileFingerprint).toBe(outcome.prepared.domainMutations[0]!.fingerprint)
    const versionRow = await admin.productQualificationProfileVersion.findUniqueOrThrow({
      where: { id: readback!.id },
    })
    expect(versionRow.supersedesProfileVersionId).toBe(PREDECESSOR_VERSION_ID)
    const head = await admin.productQualificationProfile.findFirstOrThrow({
      where: { tenantId: TENANT_ID, productId: PRODUCT_ID },
    })
    expect(head.currentVersionNumber).toBe(2)
  })

  it('uses the emitted PostgreSQL profile row id as the next refresh predecessor', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
      { versionId: VERSION_3, entryNumber: 3, evidenceIds: [EVIDENCE_3] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const build = await executeCase('build-completed')
    const emittedProfileVersionId = build.outcome.storage.profileVersionId!
    const emitted = await admin.$transaction((tx) => profiles.getExact(tx, {
      productId: PRODUCT_ID,
      profileVersion: 'profile/2',
    }))
    expect(emitted?.id).toBe(emittedProfileVersionId)

    await seedBundleArtifact('refresh-completed', 'xiwei-evidence-bundle-refresh-1')
    const refresh = await executeClaimed(await seedAgentRun('refresh-completed', {
      rewriteInput: (input) => {
        const rewritten = structuredClone(input)
        const data = rewritten.data as Record<string, unknown> & {
          predecessor: Record<string, unknown>
        }
        data.predecessor = {
          profileVersionId: emitted!.id,
          profileVersion: emitted!.profile.profileVersion,
          profileFingerprint: emitted!.profile.profileFingerprint,
          semanticFingerprint: emitted!.semanticFingerprint,
        }
        data.targetProfileVersion = 'profile/3'
        data.effectiveAt = '2026-08-13T12:00:00.000Z'
        return rewritten
      },
    }))
    const refreshMutationProfileVersionId = (refresh.prepared.domainMutations[0]!.canonicalJson as {
      profileVersionId: string
      predecessor: { profileVersionId: string }
    }).profileVersionId
    expect((refresh.prepared.domainMutations[0]!.canonicalJson as {
      predecessor: { profileVersionId: string }
    }).predecessor.profileVersionId).toBe(emittedProfileVersionId)
    expect(refreshMutationProfileVersionId).not.toBe(emittedProfileVersionId)
    const refreshRow = await admin.$transaction((tx) => profiles.getExact(tx, {
      productId: PRODUCT_ID,
      profileVersion: 'profile/3',
    }))
    expect(refreshRow?.id).toBe(refresh.storage.profileVersionId)
    expect(refreshRow?.id).toBe(refreshMutationProfileVersionId)
    const refreshVersionRow = await admin.productQualificationProfileVersion.findUniqueOrThrow({
      where: { id: refreshRow!.id },
    })
    expect(refreshVersionRow.supersedesProfileVersionId).toBe(emittedProfileVersionId)
  })

  // -------------------------------------------------------------------------
  // TDD 4/5/6/7: non-completed parity with zero canonical profile mutations
  // -------------------------------------------------------------------------
  it('refresh-contradiction-review: needs_review parity with zero profile mutations', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_4, entryNumber: 4, evidenceIds: [EVIDENCE_4] },
      { versionId: VERSION_5, entryNumber: 5, evidenceIds: [EVIDENCE_5] },
    ])
    await seedPredecessorProfile()
    await seedBundleArtifact('refresh-contradiction-review', 'xiwei-evidence-bundle-capacity-a')
    await seedBundleArtifact('refresh-contradiction-review', 'xiwei-evidence-bundle-capacity-b')
    const { filePrepared, outcome } = await executeCase('refresh-contradiction-review')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('needs_review')
    expect(outcome.prepared.domainMutations).toHaveLength(0)
    expect(outcome.storage.profileVersionId).toBeUndefined()
    // Only the seeded predecessor version remains; nothing new was appended.
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(1)
    const head = await admin.productQualificationProfile.findFirstOrThrow({
      where: { tenantId: TENANT_ID, productId: PRODUCT_ID },
    })
    expect(head.currentVersionNumber).toBe(1)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, artifactType: 'product_qualification_profile_ref' } }))
      .toBe(0)
  })

  it('build-propose-only-review: needs_review parity with zero profile mutations', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-propose-only-review', 'xiwei-evidence-bundle-build-1')
    const { filePrepared, outcome } = await executeCase('build-propose-only-review')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('needs_review')
    expect(outcome.prepared.domainMutations).toHaveLength(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    // The proposal artifact is still persisted for review.
    expect(outcome.prepared.artifacts.map((artifact) => artifact.artifactType))
      .toEqual(['product_profile_proposal'])
  })

  it('build-insufficient-evidence-stopped: stopped parity with zero profile mutations', async () => {
    await seedBundleArtifact('build-insufficient-evidence-stopped', 'xiwei-evidence-bundle-empty-1')
    const { filePrepared, outcome } = await executeCase('build-insufficient-evidence-stopped')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('stopped')
    expect(outcome.prepared.artifacts).toHaveLength(0)
    expect(outcome.prepared.domainMutations).toHaveLength(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    const skillRow = await admin.agentSkillRun.findFirstOrThrow({
      where: { tenantId: TENANT_ID, skillId: 'xiwei/build-product-profile' },
    })
    expect(skillRow.status).toBe('stopped')
  })

  it('extract-ungrounded-segment-failed: sanitized failed parity with zero profile mutations', async () => {
    await seedKnowledgeVersions([{ versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] }])
    const { filePrepared, outcome } = await executeCase('extract-ungrounded-segment-failed')

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe('failed')
    expect(outcome.prepared.result.error?.code).toMatch(/^XIWEI_/)
    expect(outcome.prepared.artifacts).toHaveLength(0)
    expect(outcome.prepared.domainMutations).toHaveLength(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    const runRow = await admin.agentRun.findFirstOrThrow({ where: { tenantId: TENANT_ID } })
    expect(runRow.status).toBe('failed')
    expect(runRow.safeError).toMatchObject({ retryable: false })
  })

  // -------------------------------------------------------------------------
  // TDD 8: exact replay converges on one Run/Skill/artifact/profile version
  // -------------------------------------------------------------------------
  it('exact replay converges on one run, skill, artifact set, and profile version', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const first = await executeCase('build-completed')
    const second = await executeClaimed(first.run)

    expectPortableDatabaseParity(first.outcome.prepared, second.prepared)
    expect(second.storage).toMatchObject({
      skillRunReplayed: true,
      artifactsReplayed: true,
      profileReplayed: true,
      primaryArtifactId: first.outcome.storage.primaryArtifactId,
      artifactRowIds: first.outcome.storage.artifactRowIds,
      profileVersionId: first.outcome.storage.profileVersionId,
    })
    expect(await admin.agentRun.count({ where: { tenantId: TENANT_ID, id: first.run.agentRunId } })).toBe(1)
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: first.run.agentRunId } })).toBe(1)
    // One receipt artifact plus one profile-ref artifact; nothing duplicated.
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: first.run.agentRunId } }))
      .toBe(2)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(1)
    const head = await admin.productQualificationProfile.findFirstOrThrow({
      where: { tenantId: TENANT_ID, productId: PRODUCT_ID },
    })
    expect(head.currentVersionNumber).toBe(1)
  })

  it('replays an accepted legacy Xiwei artifact UUID without creating the new shared-namespace UUID', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    class LegacyXiweiArtifactRunStore extends AgentRunStore {
      override async appendArtifact(...args: Parameters<AgentRunStore['appendArtifact']>) {
        const [tx, context, draft] = args
        return super.appendArtifact(tx, context, {
          ...draft,
          artifactId: xiweiArtifactStorageId(
            context.tenantId,
            draft.agentRunId,
            draft.artifactKey,
            draft.artifactVersion,
          ),
        })
      }
    }

    const first = await runtime(undefined, undefined, undefined, new LegacyXiweiArtifactRunStore())
      .executeClaimedRun({
        claim: run.claim,
        agentRunId: run.agentRunId,
        skillRunId: run.skillRunId,
        attempt: 1,
        startedAt: STARTED_AT,
        completedAt: COMPLETED_AT,
      })
    const legacyId = xiweiArtifactStorageId(
      TENANT_ID,
      run.agentRunId,
      first.prepared.artifacts[0]!.artifactId,
      first.prepared.artifacts[0]!.version,
    )
    expect(first.storage.artifactRowIds[first.prepared.artifacts[0]!.artifactId]).toBe(legacyId)

    const replayed = await executeClaimed(run)
    expect(replayed.storage.artifactRowIds[first.prepared.artifacts[0]!.artifactId]).toBe(legacyId)
    expect(replayed.storage.artifactsReplayed).toBe(true)
    expect(await admin.agentArtifact.count({
      where: {
        tenantId: TENANT_ID,
        agentRunId: run.agentRunId,
        artifactKey: first.prepared.artifacts[0]!.artifactId,
        artifactVersion: first.prepared.artifacts[0]!.version,
      },
    })).toBe(1)
  })

  // -------------------------------------------------------------------------
  // TDD 9: changed semantic input conflicts; a tampered snapshot aborts
  // -------------------------------------------------------------------------
  it('changed semantic input at the app boundary returns AGENT_RUN_CONFLICT and writes nothing', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const idempotencyKey = `xiwei-postgres-test-${randomUUID()}`
    const originalRun = await seedAgentRun('build-completed', { idempotencyKey })

    const changedInput = await caseInput('build-conflict-changed-input')
    const requestId = randomUUID()
    const context = appContext(requestId)
    const changedJobId = await createAgentRunJob(requestId)
    const changedRunId = randomUUID()
    await expect(withTenantTransaction(context, (tx) => runs.createRun(tx, context, {
      agentRunId: changedRunId,
      agentId: 'xiwei',
      contractVersion: CONTRACT_VERSION,
      schemaVersion: 'agent-portable-case/1',
      idempotencyKey,
      backgroundJobId: changedJobId,
      input: rewriteRunIdentity(changedInput, changedRunId, randomUUID(), idempotencyKey),
    }))).rejects.toMatchObject({ code: 'AGENT_RUN_CONFLICT' })
    expect(await admin.agentRun.count({ where: { tenantId: TENANT_ID } })).toBe(2)
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: originalRun.agentRunId } })).toBe(0)
  })

  it('a tampered extraction snapshot fingerprint aborts the claimed-worker transaction', async () => {
    await seedKnowledgeVersions([{ versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] }])
    const snapshotPort = await extractionSnapshotPortFor('extract-ungrounded-segment-failed')
    const original = await snapshotPort.readExtractionSnapshot(PARSE_JOB_ID)
    const tampered = { ...original!, observations: [{ tampered: true }] }
    const tamperedPort: XiweiExtractionSnapshotPort = {
      readExtractionSnapshot: async () => tampered,
    }
    const run = await seedAgentRun('extract-ungrounded-segment-failed')

    await expect(executeClaimed(run, tamperedPort)).rejects.toMatchObject({
      code: 'POSTGRES_XIWEI_SNAPSHOT_INVALID',
    })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
  })

  // -------------------------------------------------------------------------
  // TDD 10: cross-tenant artifact/profile/evidence access fails closed
  // -------------------------------------------------------------------------
  it('cross-tenant execution and reads fail closed', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const home = await seedAgentRun('build-completed')

    // A claimed job in a second tenant never sees the home tenant's run.
    const other = await seedForeignTenantClaim()
    await expect(runtime().executeClaimedRun({
      claim: other.claim,
      agentRunId: home.agentRunId,
      skillRunId: randomUUID(),
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_RUN_MISMATCH' })

    // Raw cross-tenant reads under the foreign tenant GUC are invisible.
    const invisible = await withWorkerTransaction(other.context, async (tx) => ({
      artifacts: await tx.agentArtifact.count({ where: { artifactKey: 'xiwei-evidence-bundle-build-1' } }),
      profileVersions: await tx.productQualificationProfileVersion.count(),
      evidence: await tx.knowledgeEvidence.count(),
      runs: await tx.agentRun.count(),
    }))
    expect(invisible).toEqual({ artifacts: 0, profileVersions: 0, evidence: 0, runs: 0 })

    // Writing rows carrying the home tenant id under the foreign GUC is rejected.
    await expect(withWorkerTransaction(other.context, (tx) => tx.$executeRaw`
      INSERT INTO product_qualification_profiles (tenant_id, product_id, created_by_id, updated_by_id)
      VALUES (${TENANT_ID}::uuid, ${PRODUCT_ID}::uuid, ${ACTOR_ID}::uuid, ${ACTOR_ID}::uuid)
    `)).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { code: '42501' } } } })
  })

  // -------------------------------------------------------------------------
  // TDD 11: a write failure rolls back the whole claimed-worker transaction
  // -------------------------------------------------------------------------
  it('a profile write failure rolls back skill, profile, artifacts, and terminal updates', async () => {
    // The bundle closure is fully satisfied; a phantom knowledge-evidence
    // descriptor injected into the prepared mutation's canonical evidence
    // fails closed at canonical profile write time instead.
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    const phantomEvidence = tamperingModule((prepared) => ({
      ...prepared,
      domainMutations: prepared.domainMutations.map((mutation) => ({
        ...mutation,
        canonicalJson: {
          ...mutation.canonicalJson,
          evidence: [
            ...(mutation.canonicalJson.evidence as unknown[]),
            { id: randomUUID(), tenantId: TENANT_ID, referenceKind: 'KNOWLEDGE_EVIDENCE' },
          ],
        },
      })),
    }))

    await expect(runtime(undefined, phantomEvidence).executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })

    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(runRow.completedAt).toBeNull()
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifactEvidence.count({
      where: { tenantId: TENANT_ID, artifact: { agentRunId: run.agentRunId } },
    })).toBe(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it.each([
    'after-domain',
    'after-artifact',
    'after-finish-skill',
    'after-finish-run',
  ] as const)('%s injected PostgreSQL failure rolls back domain, artifact, evidence, Skill, Run, and terminal writes', async (stage) => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    class FailingIngestion extends ProductQualificationProfileIngestionService {
      override async ingest(...args: Parameters<ProductQualificationProfileIngestionService['ingest']>) {
        await super.ingest(...args)
        throw new Error('INJECTED_AFTER_DOMAIN')
      }
    }
    class FailingRunStore extends AgentRunStore {
      override async appendArtifact(...args: Parameters<AgentRunStore['appendArtifact']>) {
        const result = await super.appendArtifact(...args)
        if (stage === 'after-artifact') throw new Error('INJECTED_AFTER_ARTIFACT')
        return result
      }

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
    const subject = runtime(
      undefined,
      undefined,
      stage === 'after-domain' ? new FailingIngestion() : undefined,
      stage === 'after-domain' ? undefined : new FailingRunStore(),
    )

    await expect(subject.executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toThrow(/^INJECTED_AFTER_/)

    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(runRow.completedAt).toBeNull()
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifactEvidence.count({
      where: { tenantId: TENANT_ID, artifact: { agentRunId: run.agentRunId } },
    })).toBe(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  // -------------------------------------------------------------------------
  // TDD 12: concurrent same-version execution converges, never duplicates
  // -------------------------------------------------------------------------
  it('concurrent same-version execution converges without duplicate history', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')

    const settled = await Promise.allSettled([executeClaimed(run), executeClaimed(run)])
    const fulfilled = settled.filter((entry) => entry.status === 'fulfilled')
    expect(fulfilled.length).toBeGreaterThanOrEqual(1)
    for (const entry of settled) {
      if (entry.status === 'rejected') {
        expect(String(entry.reason)).toMatch(
          /Unique constraint|AGENT_RUN_CONFLICT|could not serialize|agent_skill_runs_run_already_terminal/i,
        )
      }
    }
    // A later sequential execution always replays the converged state.
    const replayed = await executeClaimed(run)
    expect(replayed.storage.skillRunReplayed).toBe(true)

    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(1)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(1)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(2)
    const head = await admin.productQualificationProfile.findFirstOrThrow({
      where: { tenantId: TENANT_ID, productId: PRODUCT_ID },
    })
    expect(head.currentVersionNumber).toBe(1)
    expect(head.version).toBe(2)
  })

  // -------------------------------------------------------------------------
  // Acceptance corrections: C1 expected-head fence for refresh lineage
  // -------------------------------------------------------------------------
  it('rejects a refresh whose declared predecessor is no longer the locked latest head', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_3, entryNumber: 3, evidenceIds: [EVIDENCE_3] },
    ])
    await seedPredecessorProfile()
    await seedBundleArtifact('refresh-completed', 'xiwei-evidence-bundle-refresh-1')
    const first = await executeCase('refresh-completed')
    expect(first.outcome.prepared.result.status).toBe('completed')

    const second = await seedAgentRun('refresh-completed')
    await expect(executeClaimed(second)).rejects.toMatchObject({ code: 'PROFILE_PREDECESSOR_CONFLICT' })
    const secondRunRow = await admin.agentRun.findUniqueOrThrow({ where: { id: second.agentRunId } })
    expect(secondRunRow.status).toBe('running')
    expect(secondRunRow.completedAt).toBeNull()
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: second.agentRunId } }))
      .toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: second.agentRunId } }))
      .toBe(0)
    // Only the predecessor and the first refresh lineage remain.
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(2)
    const head = await admin.productQualificationProfile.findFirstOrThrow({
      where: { tenantId: TENANT_ID, productId: PRODUCT_ID },
    })
    expect(head.currentVersionNumber).toBe(2)
  })

  it('two concurrent refreshes from one predecessor never persist divergent lineage', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_3, entryNumber: 3, evidenceIds: [EVIDENCE_3] },
    ])
    await seedPredecessorProfile()
    await seedBundleArtifact('refresh-completed', 'xiwei-evidence-bundle-refresh-1')
    const firstRun = await seedAgentRun('refresh-completed')
    const secondRun = await seedAgentRun('refresh-completed')

    const settled = await Promise.allSettled([executeClaimed(firstRun), executeClaimed(secondRun)])
    expect(settled.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1)
    const rejected = settled.filter((entry) => entry.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason)
      .toMatchObject({ code: 'PROFILE_PREDECESSOR_CONFLICT' })

    // Identify winner/loser by the settled outcome: seeded helper runs (the
    // bundle's upstream extract run) stay in the tenant scope.
    const rejectedIndex = settled.findIndex((entry) => entry.status === 'rejected')
    const loser = rejectedIndex === 0 ? firstRun : secondRun
    const winner = rejectedIndex === 0 ? secondRun : firstRun
    const winnerRow = await admin.agentRun.findUniqueOrThrow({ where: { id: winner.agentRunId } })
    const loserRow = await admin.agentRun.findUniqueOrThrow({ where: { id: loser.agentRunId } })
    expect(winnerRow.status).toBe('completed')
    expect(loserRow.status).toBe('running')
    expect(loserRow.completedAt).toBeNull()
    // The loser's Skill/profile/artifact/evidence/terminal writes all rolled
    // back; the app-created Run stays recoverable under the retry model.
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: loser.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: loser.agentRunId } })).toBe(0)
    expect(await admin.agentArtifactEvidence.count({
      where: { tenantId: TENANT_ID, artifact: { agentRunId: loser.agentRunId } },
    })).toBe(0)
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: winner.agentRunId } })).toBe(1)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(2)
    const head = await admin.productQualificationProfile.findFirstOrThrow({
      where: { tenantId: TENANT_ID, productId: PRODUCT_ID },
    })
    expect(head.currentVersionNumber).toBe(2)
  })

  it('rejects a prepared refresh mutation whose predecessor identity drifted from the declared binding', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_3, entryNumber: 3, evidenceIds: [EVIDENCE_3] },
    ])
    await seedPredecessorProfile()
    await seedBundleArtifact('refresh-completed', 'xiwei-evidence-bundle-refresh-1')
    const run = await seedAgentRun('refresh-completed')
    const drifted = tamperingModule((prepared) => ({
      ...prepared,
      domainMutations: prepared.domainMutations.map((mutation) => ({
        ...mutation,
        canonicalJson: {
          ...mutation.canonicalJson,
          predecessor: {
            ...(mutation.canonicalJson.predecessor as Record<string, unknown>),
            profileFingerprint: '0'.repeat(64),
          },
        },
      })),
    }))
    await expect(runtime(undefined, drifted).executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(1)
  })

  // -------------------------------------------------------------------------
  // Acceptance corrections: I2 exact knowledge-evidence product/file binding
  // -------------------------------------------------------------------------
  it('rejects a build bundle carrying same-tenant foreign-product evidence', async () => {
    await seedKnowledgeVersions([{ versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] }])
    const foreign = await seedForeignProductKnowledgeEvidence(EVIDENCE_2)
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', (bundle) => ({
      ...bundle,
      evidenceRefs: (bundle.evidenceRefs ?? []).map((ref) => ref.id === EVIDENCE_2
        ? {
          ...ref,
          sourceId: foreign.productFileId,
          claim: foreign.claim,
          capturedAt: foreign.capturedAt,
          confidence: foreign.confidence / 100,
        }
        : ref),
    }))
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects a build bundle whose declared knowledge evidence content drifted from the stored row', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', (bundle) => ({
      ...bundle,
      evidenceRefs: (bundle.evidenceRefs ?? []).map((ref) => ref.id === EVIDENCE_2
        ? { ...ref, claim: 'A tampered OEM support claim.' }
        : ref),
    }))
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects a refresh whose predecessor knowledge evidence belongs to a foreign product file', async () => {
    const foreign = await seedForeignProductKnowledgeEvidence(randomUUID())
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      // Knowledge history is append-only: the foreign file binding is seeded,
      // never rewritten after the fact.
      { versionId: VERSION_3, entryNumber: 3, evidenceIds: [EVIDENCE_3], productFileId: foreign.productFileId },
    ])
    await seedPredecessorProfile()
    await seedBundleArtifact('refresh-completed', 'xiwei-evidence-bundle-refresh-1')
    const run = await seedAgentRun('refresh-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(1)
  })

  // -------------------------------------------------------------------------
  // Job attempts and persisted Skill attempts are independent sequences.
  // -------------------------------------------------------------------------
  it('reclaimed job attempt 2 starts persisted Skill attempt 1 when no SkillRun committed', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    await admin.backgroundJob.update({
      where: { id: run.claim.jobId },
      data: { generation: 2, attemptCount: 2 },
    })
    await admin.jobAttempt.create({ data: {
      tenantId: TENANT_ID,
      backgroundJobId: run.claim.jobId,
      generation: 2,
      attemptNumber: 2,
      workerId: 'worker-xiwei-reclaimed-test',
      startedAt: new Date(STARTED_AT),
    } })
    await expect(runtime().executeClaimedRun({
      claim: { ...run.claim, generation: 2, attemptNumber: 2 },
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 99,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).resolves.toMatchObject({ prepared: { result: { status: 'completed' } } })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('completed')
    const skillRun = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: run.skillRunId } })
    expect(skillRun.attempt).toBe(1)
  })

  it('aborts when the claimed job is reclaimed while preparation is in flight', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    const run = await seedAgentRun('extract-completed')
    const inner = await extractionSnapshotPortFor('extract-completed')
    const reclaiming: XiweiExtractionSnapshotPort = {
      readExtractionSnapshot: async (parseJobId) => {
        const snapshot = await inner.readExtractionSnapshot(parseJobId)
        await admin.backgroundJob.update({
          where: { id: run.claim.jobId },
          data: { generation: 2, attemptCount: 2 },
        })
        return snapshot
      },
    }
    await expect(runtime(reclaiming).executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'AGENT_RUN_JOB_MISMATCH' })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
  })

  // -------------------------------------------------------------------------
  // Acceptance corrections: M1 adapter boundary validation
  // -------------------------------------------------------------------------
  it('rejects a prepared execution whose artifact evidence closure is incomplete', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    const broken = tamperingModule((prepared) => ({
      ...prepared,
      artifacts: prepared.artifacts.map((artifact, index) => index === 0
        ? { ...artifact, evidenceIds: [...artifact.evidenceIds, EVIDENCE_3] }
        : artifact),
    }))
    await expect(runtime(undefined, broken).executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    const runRow = await admin.agentRun.findUniqueOrThrow({ where: { id: run.agentRunId } })
    expect(runRow.status).toBe('running')
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  // -------------------------------------------------------------------------
  // Second independent-review corrections: C2/I5/I6/I7/I8
  // -------------------------------------------------------------------------
  function extraPreparedArtifact(artifactType: 'product_profile_proposal' | 'product_evidence_bundle' = 'product_profile_proposal'):
    PreparedAgentExecution['artifacts'][number] {
    return {
      artifactId: `xiwei-extra-${artifactType}`,
      entityId: PRODUCT_ID,
      artifactType,
      schemaVersion: artifactType === 'product_profile_proposal'
        ? 'xiwei-product-profile-proposal/1'
        : 'xiwei-product-evidence-bundle/1',
      version: 'extra/1',
      fingerprint: 'e'.repeat(64),
      canonicalJson: { tenantId: TENANT_ID, productId: PRODUCT_ID },
      evidenceIds: [],
    }
  }

  it('enforces operation/status cardinality and rolls back when a completed mutation is deleted', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    const missingMutation = tamperingModule((prepared) => ({ ...prepared, domainMutations: [] }))
    await expect(executeClaimedWithModule(run, missingMutation)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects extra artifacts on review/stopped/failed statuses', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-propose-only-review', 'xiwei-evidence-bundle-build-1')
    const reviewRun = await seedAgentRun('build-propose-only-review')
    await expect(executeClaimedWithModule(reviewRun, tamperingModule((prepared) => ({
      ...prepared,
      artifacts: [...prepared.artifacts, extraPreparedArtifact()],
    })))).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: reviewRun.agentRunId } })).toBe(0)

    await seedBundleArtifact('build-insufficient-evidence-stopped', 'xiwei-evidence-bundle-empty-1')
    const stoppedRun = await seedAgentRun('build-insufficient-evidence-stopped')
    await expect(executeClaimedWithModule(stoppedRun, tamperingModule((prepared) => ({
      ...prepared,
      artifacts: [extraPreparedArtifact()],
    })))).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: stoppedRun.agentRunId } })).toBe(0)

    const failedRun = await seedAgentRun('extract-ungrounded-segment-failed')
    const snapshots = await extractionSnapshotPortFor('extract-ungrounded-segment-failed')
    await expect(executeClaimedWithModule(failedRun, tamperingModule((prepared) => ({
      ...prepared,
      artifacts: [extraPreparedArtifact('product_evidence_bundle')],
    })), snapshots)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: failedRun.agentRunId } })).toBe(0)
  })

  it('requires Xiwei result artifact/proposal cardinality at the adapter boundary', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const completedRun = await seedAgentRun('build-completed')
    await expect(executeClaimedWithModule(completedRun, tamperingModule((prepared) => {
      const data = { ...prepared.result.data } as Record<string, unknown>
      delete data.artifact
      return { ...prepared, result: { ...prepared.result, data } }
    }))).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: completedRun.agentRunId } })).toBe(0)

    await seedBundleArtifact('build-propose-only-review', 'xiwei-evidence-bundle-build-1')
    const reviewRun = await seedAgentRun('build-propose-only-review')
    await expect(executeClaimedWithModule(reviewRun, tamperingModule((prepared) => {
      const data = { ...prepared.result.data } as Record<string, unknown>
      delete data.proposal
      return { ...prepared, result: { ...prepared.result, data } }
    }))).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: reviewRun.agentRunId } })).toBe(0)
  })
  it('accepts multiple logical producers when the declared producer row is exact', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed')
    const outcome = await executeClaimed(run)
    expect(outcome.prepared.result.status).toBe('completed')
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(2)
  })

  it('rejects a bundle input without exact persisted producer identity', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const run = await seedAgentRun('build-completed', {
      rewriteInput: (input) => {
        const rewritten = structuredClone(input)
        const data = rewritten.data as { evidenceBundle: Record<string, unknown> }
        delete data.evidenceBundle.producer
        return rewritten
      },
    })
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects a bundle source hash that disagrees with ProductFile.sha256', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', (bundle) => ({
      ...bundle,
      sourceFileSha256: '0'.repeat(64),
    }))
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects a non-knowledge bundle evidence ref with a foreign source identity', async () => {
    await seedBundleArtifact('build-insufficient-evidence-stopped', 'xiwei-evidence-bundle-empty-1', (bundle) => ({
      ...bundle,
      evidenceRefs: [{
        id: `human-review:${PRODUCT_ID}`,
        tenantId: TENANT_ID,
        referenceKind: 'human_review',
        sourceType: 'human',
        sourceId: randomUUID(),
        claim: 'A human review note must not enter the persisted product bundle.',
        capturedAt: STARTED_AT,
        confidence: 1,
      }],
    }))
    const run = await seedAgentRun('build-insufficient-evidence-stopped')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
  })

  it('rejects mutation identity or complete evidence-ref field drift before writes', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const tamperCases = [
      tamperingModule((prepared) => ({
        ...prepared,
        domainMutations: prepared.domainMutations.map((mutation) => ({
          ...mutation,
          identity: `${PRODUCT_ID}:tampered-profile`,
        })),
      })),
      tamperingModule((prepared) => ({
        ...prepared,
        domainMutations: prepared.domainMutations.map((mutation) => ({
          ...mutation,
          canonicalJson: {
            ...mutation.canonicalJson,
            evidence: (mutation.canonicalJson.evidence as Array<Record<string, unknown>>).map((entry) => ({
              ...entry,
              tenantId: '99999999-9999-4999-8999-999999999999',
            })),
          },
        })),
      })),
    ]
    for (const module of tamperCases) {
      const run = await seedAgentRun('build-completed')
      await expect(executeClaimedWithModule(run, module)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
      expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
      expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
      expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    }
  })

  it('rejects a bundle produced by a non-Xiwei run even when its logical tuple matches', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', undefined, { producerAgentId: 'guanlan' })
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
  })

  it('rejects a bundle whose canonical parse graph was changed even after row fingerprints were recomputed', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', (bundle) => ({
      ...bundle,
      parseJobId: randomUUID(),
    }))
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects a bundle whose canonical ProductFile identity was changed', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', (bundle) => ({
      ...bundle,
      productFileId: randomUUID(),
    }))
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects a bundle whose canonical KnowledgeVersion set was changed', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1', (bundle) => ({
      ...bundle,
      knowledgeVersionIds: [randomUUID()],
    }))
    const run = await seedAgentRun('build-completed')
    await expect(executeClaimed(run)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_BINDING_MISMATCH' })
    expect(await admin.productQualificationProfile.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('rejects prepared result, artifact, mutation, and tenant closure tampering before writes', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    const tamperCases: Array<{
      label: string
      mutate: (prepared: PreparedAgentExecution) => PreparedAgentExecution
    }> = [
      {
        label: 'result artifact fingerprint',
        mutate: (prepared) => ({
          ...prepared,
          result: {
            ...prepared.result,
            data: {
              ...prepared.result.data,
              artifact: { ...(prepared.result.data.artifact as Record<string, unknown>), fingerprint: '0'.repeat(64) },
            },
          },
        }),
      },
      {
        label: 'mutation evidence subset',
        mutate: (prepared) => ({
          ...prepared,
          domainMutations: prepared.domainMutations.map((mutation) => ({ ...mutation, evidenceIds: [] })),
        }),
      },
      {
        label: 'result evidence subset',
        mutate: (prepared) => ({
          ...prepared,
          result: { ...prepared.result, evidenceRefs: prepared.result.evidenceRefs.slice(0, 1) },
        }),
      },
      {
        label: 'prepared tenant',
        mutate: (prepared) => ({ ...prepared, tenantId: '99999999-9999-4999-8999-999999999999' }),
      },
      {
        label: 'artifact profile version identity',
        mutate: (prepared) => ({
          ...prepared,
          artifacts: prepared.artifacts.map((artifact) => artifact.artifactType === 'product_qualification_profile_ref'
            ? {
              ...artifact,
              canonicalJson: {
                ...artifact.canonicalJson,
                profileVersionId: '99999999-9999-4999-8999-999999999999',
              },
            }
            : artifact),
        }),
      },
      {
        label: 'mutation profile body with stale declared fingerprint',
        mutate: (prepared) => ({
          ...prepared,
          domainMutations: prepared.domainMutations.map((mutation) => ({
            ...mutation,
            canonicalJson: {
              ...mutation.canonicalJson,
              profile: {
                ...(mutation.canonicalJson.profile as Record<string, unknown>),
                identity: {
                  ...((mutation.canonicalJson.profile as Record<string, unknown>).identity as Record<string, unknown>),
                  canonicalName: {
                    ...(((mutation.canonicalJson.profile as Record<string, unknown>).identity as Record<string, unknown>)
                      .canonicalName as Record<string, unknown>),
                    value: 'Aurora 5000 tampered',
                  },
                },
              },
            },
          })),
        }),
      },
    ]
    for (const { label, mutate } of tamperCases) {
      const run = await seedAgentRun('build-completed')
      await expect(runtime(undefined, tamperingModule(mutate)).executeClaimedRun({
        claim: run.claim,
        agentRunId: run.agentRunId,
        skillRunId: run.skillRunId,
        attempt: 1,
        startedAt: STARTED_AT,
        completedAt: COMPLETED_AT,
      }), label).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
      expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
      expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(0)
    }
  })

  it('rejects synchronized stale-fingerprint profile tampering before ingestion', async () => {
    await seedKnowledgeVersions([
      { versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] },
      { versionId: VERSION_2, entryNumber: 2, evidenceIds: [EVIDENCE_2] },
    ])
    await seedBundleArtifact('build-completed', 'xiwei-evidence-bundle-build-1')
    let ingestCalled = false
    const realIngestion = new ProductQualificationProfileIngestionService()
    const guardedIngestion = {
      ingest: (...args: Parameters<ProductQualificationProfileIngestionService['ingest']>) => {
        ingestCalled = true
        return realIngestion.ingest(...args)
      },
    } as unknown as ProductQualificationProfileIngestionService
    const run = await seedAgentRun('build-completed')
    const tampered = tamperingModule((prepared) => {
      const profileArtifact = prepared.artifacts.find(
        (artifact) => artifact.artifactType === 'product_qualification_profile_ref',
      )!
      const profile = profileArtifact.canonicalJson.profile as Record<string, unknown>
      const changedProfile = {
        ...profile,
        identity: {
          ...(profile.identity as Record<string, unknown>),
          canonicalName: {
            ...((profile.identity as Record<string, unknown>).canonicalName as Record<string, unknown>),
            value: 'Aurora 5000 synchronized tamper',
          },
        },
      }
      return {
        ...prepared,
        artifacts: prepared.artifacts.map((artifact) => artifact.artifactType === 'product_qualification_profile_ref'
          ? { ...artifact, canonicalJson: { ...artifact.canonicalJson, profile: structuredClone(changedProfile) } }
          : artifact),
        domainMutations: prepared.domainMutations.map((mutation) => ({
          ...mutation,
          canonicalJson: { ...mutation.canonicalJson, profile: structuredClone(changedProfile) },
        })),
      }
    })
    await expect(executeClaimedWithModule(run, tampered, undefined, guardedIngestion))
      .rejects.toMatchObject({ code: 'POSTGRES_XIWEI_PREPARED_INVALID' })
    expect(ingestCalled).toBe(false)
    expect(await admin.agentSkillRun.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { tenantId: TENANT_ID, agentRunId: run.agentRunId } })).toBe(0)
    expect(await admin.productQualificationProfileVersion.count({ where: { tenantId: TENANT_ID } })).toBe(0)
  })

  it('holds the exact claim rows through commit so reclaim receives a lock timeout', async () => {
    await seedKnowledgeVersions([{ versionId: VERSION_1, entryNumber: 1, evidenceIds: [EVIDENCE_1] }])
    const run = await seedAgentRun('extract-completed')
    let locked = false
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const transaction = worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${run.requestId}, true)`
      await runs.fenceJobExecutionContext(tx, run.claim)
      locked = true
      await held
    })
    while (!locked) await new Promise((resolve) => setTimeout(resolve, 5))
    await expect(admin.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`
      await tx.backgroundJob.update({ where: { id: run.claim.jobId }, data: { generation: 2 } })
    })).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { code: '55P03' } } } })
    release()
    await transaction
  })

  // -------------------------------------------------------------------------
  // Execution helpers
  // -------------------------------------------------------------------------

  function runtime(
    snapshots?: XiweiExtractionSnapshotPort,
    module?: PortableAgentModule,
    ingestion?: ProductQualificationProfileIngestionService,
    runStore?: AgentRunStore,
  ): XiweiProfileRuntime {
    return new XiweiProfileRuntime({
      prisma: worker,
      snapshots: snapshots ?? { readExtractionSnapshot: async () => null },
      ...(module ? { module } : {}),
      ...(ingestion ? { ingestion } : {}),
      ...(runStore ? { runs: runStore } : {}),
    })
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

  interface SeededRun {
    readonly agentRunId: string
    readonly skillRunId: string
    readonly requestId: string
    readonly claim: { jobId: string, generation: number, attemptNumber: number }
  }

  async function executeCase(caseId: string): Promise<{
    filePrepared: PreparedAgentExecution
    outcome: Awaited<ReturnType<XiweiProfileRuntime['executeClaimedRun']>>
    run: SeededRun
  }> {
    const caseSnapshot = await FileCaseReader.open(caseRoot(caseId))
    const filePrepared = await portableModule.prepare(
      structuredClone(caseSnapshot.input.context),
      structuredClone(caseSnapshot.input),
      caseSnapshot.ports,
    )
    const snapshotPort = caseSnapshot.manifest.providerFixtures.some((fixture) => fixture.id === PARSE_JOB_ID)
      ? await extractionSnapshotPortFor(caseId)
      : undefined
    const run = await seedAgentRun(caseId)
    const outcome = await executeClaimed(run, snapshotPort)
    return { filePrepared, outcome, run }
  }

  function executeClaimed(
    run: SeededRun,
    snapshots?: XiweiExtractionSnapshotPort,
  ): ReturnType<XiweiProfileRuntime['executeClaimedRun']> {
    return runtime(snapshots).executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })
  }

  function executeClaimedWithModule(
    run: SeededRun,
    module: PortableAgentModule,
    snapshots?: XiweiExtractionSnapshotPort,
    ingestion?: ProductQualificationProfileIngestionService,
  ): ReturnType<XiweiProfileRuntime['executeClaimedRun']> {
    return runtime(snapshots, module, ingestion).executeClaimedRun({
      claim: run.claim,
      agentRunId: run.agentRunId,
      skillRunId: run.skillRunId,
      attempt: 1,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })
  }

  async function seedAgentRun(
    caseId: string,
    options: {
      idempotencyKey?: string
      rewriteInput?: (input: AgentSkillInput) => AgentSkillInput
      agentId?: 'xiwei' | 'guanlan'
    } = {},
  ): Promise<SeededRun> {
    const input = await caseInput(caseId)
    const agentRunId = randomUUID()
    const skillRunId = randomUUID()
    const idempotencyKey = options.idempotencyKey ?? `xiwei-postgres-test-${randomUUID()}`
    const requestId = randomUUID()
    const jobId = await createAgentRunJob(requestId)
    const context = appContext(requestId)
    const agentId = options.agentId ?? 'xiwei'
    const producerBoundInput = bindProducerRefs(input)
    const rewritten = rewriteRunIdentity(
      options.rewriteInput ? options.rewriteInput(producerBoundInput) : producerBoundInput,
      agentRunId,
      skillRunId,
      idempotencyKey,
      agentId,
    )
    const created = await withTenantTransaction(context, (tx) => runs.createRun(tx, context, {
      agentRunId,
      agentId,
      contractVersion: CONTRACT_VERSION,
      schemaVersion: 'agent-portable-case/1',
      idempotencyKey,
      backgroundJobId: jobId,
      input: rewritten,
    }))
    expect(created.replayed).toBe(false)
    await claimJob(jobId)
    return { agentRunId, skillRunId, requestId, claim: { jobId, generation: 1, attemptNumber: 1 } }
  }

  function bindProducerRefs(input: AgentSkillInput): AgentSkillInput {
    const rewritten = structuredClone(input)
    const data = rewritten.data as {
      evidenceBundle?: GoldenBundleRef & { producer?: unknown }
      evidenceBundles?: Array<GoldenBundleRef & { producer?: unknown }>
    }
    const refs = [
      ...(data.evidenceBundle ? [data.evidenceBundle] : []),
      ...(data.evidenceBundles ?? []),
    ]
    for (const reference of refs) {
      const producer = producerRefs.get(reference.artifactId)
      if (producer) reference.producer = structuredClone(producer)
    }
    return rewritten
  }

  // -------------------------------------------------------------------------
  // Seed helpers
  // -------------------------------------------------------------------------

  async function seedCore(): Promise<void> {
    await admin.user.create({ data: {
      id: CREATOR_ID,
      emailNormalized: `xiwei-creator-${randomUUID()}@aivoya.local`,
      displayName: 'Xiwei parity creator',
    } })
    await admin.tenant.create({ data: {
      id: TENANT_ID,
      slug: `xiwei-parity-${randomUUID().slice(0, 8)}`,
      name: 'Xiwei parity tenant',
      createdById: CREATOR_ID,
    } })
    await admin.user.create({ data: {
      id: ACTOR_ID,
      emailNormalized: `xiwei-actor-${randomUUID()}@aivoya.local`,
      displayName: 'Xiwei parity actor',
    } })
    await admin.membership.create({ data: { tenantId: TENANT_ID, userId: ACTOR_ID, status: 'ACTIVE' } })
    await admin.product.create({ data: {
      id: PRODUCT_ID,
      tenantId: TENANT_ID,
      name: 'Aurora 5000',
      createdById: ACTOR_ID,
      updatedById: ACTOR_ID,
    } })
    const upload = await admin.fileUpload.create({ data: {
      tenantId: TENANT_ID,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey: `tenants/${TENANT_ID}/uploads/${randomUUID()}/product.txt`,
      originalName: 'product.txt',
      declaredMimeType: 'text/plain',
      declaredSize: 59n,
      detectedMimeType: 'text/plain',
      verifiedSize: 59n,
      sha256: '2a948a582bdfe5c7d16b00512b7e8bf2db3af3c374425bc9ec32741d0850105f',
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date('2026-08-20T00:00:00.000Z'),
      completedAt: new Date('2026-08-01T00:00:00.000Z'),
      consumedAt: new Date('2026-08-01T00:00:00.000Z'),
      consumerType: 'PRODUCT_FILE',
      consumerId: PRODUCT_FILE_ID,
      createdById: ACTOR_ID,
    } })
    await admin.productFile.create({ data: {
      id: PRODUCT_FILE_ID,
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: 'text/plain',
      size: 59n,
      sha256: upload.sha256!,
      kind: 'DOCUMENT',
      status: 'PARSED',
      createdById: ACTOR_ID,
    } })
    const parseJobBackground = await admin.backgroundJob.create({ data: {
      tenantId: TENANT_ID,
      type: 'product.parse.v1',
      businessKey: `parse:${PRODUCT_FILE_ID}:${randomUUID()}`,
      requestedById: ACTOR_ID,
      requestId: randomUUID(),
      input: { productFileId: PRODUCT_FILE_ID },
    } })
    await admin.parseJob.create({ data: {
      id: PARSE_JOB_ID,
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      productFileId: PRODUCT_FILE_ID,
      backgroundJobId: parseJobBackground.id,
      pipelineVersion: 'v-xiwei-parity',
      requestedById: ACTOR_ID,
    } })
  }

  async function seedKnowledgeVersions(
    versions: ReadonlyArray<{
      versionId: string
      entryNumber: number
      evidenceIds: readonly string[]
      productFileId?: string
    }>,
  ): Promise<void> {
    for (const { versionId, entryNumber, evidenceIds, productFileId = PRODUCT_FILE_ID } of versions) {
      const entryId = `aa000000-0000-4000-8000-0000000000${String(entryNumber).padStart(2, '0')}`
      await admin.knowledgeEntry.create({ data: {
        id: entryId,
        tenantId: TENANT_ID,
        productId: PRODUCT_ID,
        dimension: 'FACTS',
        status: 'ACTIVE',
        currentVersionNumber: 1,
        createdById: ACTOR_ID,
        updatedById: ACTOR_ID,
      } })
      await admin.knowledgeVersion.create({ data: {
        id: versionId,
        tenantId: TENANT_ID,
        entryId,
        versionNumber: 1,
        title: `Golden entry ${entryNumber}`,
        body: `Golden entry ${entryNumber} body.`,
        confidence: 90,
        origin: 'AI_EXTRACTED',
        sourceParseJobId: PARSE_JOB_ID,
        createdById: ACTOR_ID,
        createdAt: new Date('2026-08-02T00:00:00.000Z'),
      } })
      for (const evidenceId of evidenceIds) {
        const seed = EVIDENCE_SEEDS[evidenceId as keyof typeof EVIDENCE_SEEDS]
        await admin.knowledgeEvidence.create({ data: {
          id: evidenceId,
          tenantId: TENANT_ID,
          knowledgeVersionId: versionId,
          productFileId,
          locatorType: 'PAGE',
          pageNumber: 1,
          excerpt: seed.claim,
          excerptSha256: createHash('sha256').update(seed.claim, 'utf8').digest('hex'),
          confidence: seed.confidence,
          createdAt: new Date(seed.capturedAt),
        } })
      }
    }
  }

  // A second product graph in the SAME tenant: its knowledge evidence must
  // never be accepted into the golden product's bundle or predecessor closure.
  async function seedForeignProductKnowledgeEvidence(evidenceId: string): Promise<{
    productId: string
    productFileId: string
    claim: string
    confidence: number
    capturedAt: string
  }> {
    const productId = randomUUID()
    const productFileId = randomUUID()
    const claim = 'A foreign product confidential memo excerpt.'
    const confidence = 77
    const capturedAt = '2026-08-05T00:00:00.000Z'
    const sha256 = createHash('sha256').update(claim, 'utf8').digest('hex')
    await admin.product.create({ data: {
      id: productId,
      tenantId: TENANT_ID,
      name: 'Foreign product',
      createdById: ACTOR_ID,
      updatedById: ACTOR_ID,
    } })
    const upload = await admin.fileUpload.create({ data: {
      tenantId: TENANT_ID,
      providerKey: 's3',
      providerUploadId: randomUUID(),
      objectKey: `tenants/${TENANT_ID}/uploads/${randomUUID()}/foreign.txt`,
      originalName: 'foreign.txt',
      declaredMimeType: 'text/plain',
      declaredSize: BigInt(claim.length),
      detectedMimeType: 'text/plain',
      verifiedSize: BigInt(claim.length),
      sha256,
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date('2026-08-20T00:00:00.000Z'),
      completedAt: new Date('2026-08-05T00:00:00.000Z'),
      consumedAt: new Date('2026-08-05T00:00:00.000Z'),
      consumerType: 'PRODUCT_FILE',
      consumerId: productFileId,
      createdById: ACTOR_ID,
    } })
    await admin.productFile.create({ data: {
      id: productFileId,
      tenantId: TENANT_ID,
      productId,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: 'text/plain',
      size: BigInt(claim.length),
      sha256,
      kind: 'DOCUMENT',
      status: 'PARSED',
      createdById: ACTOR_ID,
    } })
    const entryId = randomUUID()
    const versionId = randomUUID()
    await admin.knowledgeEntry.create({ data: {
      id: entryId,
      tenantId: TENANT_ID,
      productId,
      dimension: 'FACTS',
      status: 'ACTIVE',
      currentVersionNumber: 1,
      createdById: ACTOR_ID,
      updatedById: ACTOR_ID,
    } })
    await admin.knowledgeVersion.create({ data: {
      id: versionId,
      tenantId: TENANT_ID,
      entryId,
      versionNumber: 1,
      title: 'Foreign entry',
      body: 'Foreign entry body.',
      confidence: 77,
      origin: 'AI_EXTRACTED',
      sourceParseJobId: PARSE_JOB_ID,
      createdById: ACTOR_ID,
      createdAt: new Date(capturedAt),
    } })
    await admin.knowledgeEvidence.create({ data: {
      id: evidenceId,
      tenantId: TENANT_ID,
      knowledgeVersionId: versionId,
      productFileId,
      locatorType: 'PAGE',
      pageNumber: 1,
      excerpt: claim,
      excerptSha256: sha256,
      confidence,
      createdAt: new Date(capturedAt),
    } })
    return { productId, productFileId, claim, confidence, capturedAt }
  }

  async function seedBundleArtifact(
    caseId: string,
    artifactKey: string,
    mutate?: (
      bundle: Record<string, unknown> & { evidenceRefs?: AgentEvidenceRef[] },
    ) => Record<string, unknown> & { evidenceRefs?: AgentEvidenceRef[] },
    options: { producerAgentId?: 'xiwei' | 'guanlan' } = {},
  ): Promise<void> {
    const input = await caseInput(caseId)
    const reference = findBundleRefs(input).find((ref) => ref.artifactId === artifactKey)
    expect(reference, `bundle reference ${artifactKey} in ${caseId}`).toBeDefined()
    const provider = await readGoldenJson(`${caseId}/providers/${artifactKey}.json`) as {
      canonicalJson: { bundle: Record<string, unknown> & { evidenceRefs?: AgentEvidenceRef[] } }
    }
    const bundle = mutate ? mutate(provider.canonicalJson.bundle) : provider.canonicalJson.bundle
    const producerAgentId = options.producerAgentId ?? 'xiwei'
    const producerSkillId = producerAgentId === 'xiwei'
      ? 'xiwei/extract-product-evidence' as const
      : 'guanlan/research-target-market' as const
    const upstream = await seedAgentRun('extract-completed', {
      agentId: producerAgentId,
    })
    const context: TenantTransactionContext = {
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      requestId: upstream.requestId,
    }
    // Source bundles are accepted only from a terminal Xiwei producer. Build
    // the producer through the same AgentRunStore boundaries as production:
    // start a running extraction skill, append its bundle, write its primary
    // receipt, then finish the skill and run. Direct terminal inserts are
    // intentionally rejected by the append-only runtime triggers.
    const upstreamInput = rewriteRunIdentity(
      await caseInput('extract-completed'),
      upstream.agentRunId,
      upstream.skillRunId,
      `xiwei-upstream-${randomUUID()}`,
      producerAgentId,
    )
    const receiptEvidenceRefs = bundle.evidenceRefs && bundle.evidenceRefs.length > 0
      ? bundle.evidenceRefs
      : [{
        id: `synthetic-upstream:${upstream.agentRunId}`,
        tenantId: TENANT_ID,
        referenceKind: 'human_review' as const,
        sourceType: 'human' as const,
        sourceId: `synthetic-upstream:${upstream.agentRunId}`,
        claim: 'Synthetic producer receipt for an empty evidence bundle.',
        capturedAt: STARTED_AT,
        confidence: 1,
      }]
    await withWorkerTransaction(context, async (tx) => {
      await runs.startSkillRun(tx, context, {
        agentRunId: upstream.agentRunId,
        skillRunId: upstream.skillRunId,
        skillId: producerSkillId,
        skillVersion: portableModule.moduleVersion,
        attempt: 1,
        input: upstreamInput,
        startedAt: STARTED_AT,
      })
      const appended = await runs.appendArtifact(tx, context, {
        artifactId: xiweiArtifactStorageId(TENANT_ID, upstream.agentRunId, reference.artifactId, reference.version),
        agentRunId: upstream.agentRunId,
        skillRunId: upstream.skillRunId,
        artifactKey: reference.artifactId,
        artifactType: reference.artifactType,
        artifactVersion: reference.version,
        schemaVersion: reference.schemaVersion,
        status: 'final',
        canonicalJson: bundle,
        nativeFingerprint: reference.fingerprint,
        evidenceRefs: bundle.evidenceRefs ?? [],
      })
      producerRefs.set(reference.artifactId, {
        artifactRowId: appended.artifactId,
        agentRunId: upstream.agentRunId,
        agentSkillRunId: upstream.skillRunId,
        contentFingerprint: computeAgentArtifactFingerprint(bundle),
      })
      await runs.finishSkillRun(tx, context, {
        agentRunId: upstream.agentRunId,
        skillRunId: upstream.skillRunId,
        result: {
          status: 'completed',
        skillId: producerSkillId,
          data: {
            artifact: reference,
            summary: 'Synthetic Xiwei extraction producer for PostgreSQL parity.',
          },
          evidenceRefs: receiptEvidenceRefs,
          telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'synthetic/1', promptVersion: 'synthetic/1' },
          nextHandoffs: producerAgentId === 'xiwei' ? ['xiwei/build-product-profile'] : [],
        },
        completedAt: COMPLETED_AT,
      })
      await runs.finishRun(tx, context, {
        agentRunId: upstream.agentRunId,
        status: 'completed',
        completedAt: COMPLETED_AT,
      })
    })
  }

  async function seedPredecessorProfile(): Promise<void> {
    const provider = await readGoldenJson('refresh-completed/providers/99999999-9999-4999-8999-999999999991.json') as {
      canonicalJson: {
        profileVersion: string
        profileFingerprint: string
        semanticFingerprint: string
        effectiveAt: string
        profile: ProductQualificationProfile
        evidence: ProductQualificationEvidenceDescriptor[]
        sourceLineage: {
          productFileId: string
          parseJobId: string
          sourceFileSha256: string
          knowledgeVersionIds: string[]
        }
      }
    }
    const canonical = provider.canonicalJson
    expect(canonical.profileFingerprint).toBe(PREDECESSOR_FINGERPRINT)
    expect(canonical.semanticFingerprint).toBe(PREDECESSOR_SEMANTIC_FINGERPRINT)
    const profile = createProductQualificationProfile(canonical.profile)
    expect(profile.profileFingerprint).toBe(PREDECESSOR_FINGERPRINT)
    const assertions = serializeProductQualificationProfileAssertions(profile, canonical.evidence)

    const head = await admin.productQualificationProfile.create({ data: {
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      currentVersionNumber: 1,
      createdById: ACTOR_ID,
      updatedById: ACTOR_ID,
    } })
    await admin.productQualificationProfileVersion.create({
      data: {
        id: PREDECESSOR_VERSION_ID,
        tenantId: TENANT_ID,
        profileId: head.id,
        productId: PRODUCT_ID,
        versionNumber: 1,
        profileVersion: canonical.profileVersion,
        profileFingerprint: canonical.profileFingerprint,
        semanticFingerprint: canonical.semanticFingerprint,
        schemaVersion: PRODUCT_QUALIFICATION_PROFILE_SCHEMA_VERSION,
        effectiveAt: new Date(canonical.effectiveAt),
        canonicalMetadata: {
          sourceLineage: canonical.sourceLineage,
        },
        evidenceRefs: profile.evidenceRefs,
        unstructuredEvidenceRefs: profile.unstructuredEvidenceRefs,
        createdById: ACTOR_ID,
        assertions: { create: assertions.map((assertion) => ({
          criterion: assertion.criterion,
          state: assertion.state,
          ...(assertion.value === null ? {} : { value: assertion.value as Prisma.InputJsonValue }),
          ...(assertion.confidence === null ? {} : { confidence: assertion.confidence }),
          reason: assertion.reason,
          ...(assertion.suggestedEvidenceType === null ? {} : { suggestedEvidenceType: assertion.suggestedEvidenceType }),
          ...(assertion.derivationRuleId === null ? {} : { derivationRuleId: assertion.derivationRuleId }),
          ...(assertion.contradictionReason === null ? {} : { contradictionReason: assertion.contradictionReason }),
          ...(assertion.observedAt === null ? {} : { observedAt: assertion.observedAt }),
          ...(assertion.expiresAt === null ? {} : { expiresAt: assertion.expiresAt }),
          evidenceLinks: { create: assertion.evidenceLinks.map((link) => ({
            evidenceRef: link.evidenceRef,
            referenceKind: link.referenceKind,
            role: link.role,
            ...(link.knowledgeEvidenceId === null ? {} : { knowledgeEvidenceId: link.knowledgeEvidenceId }),
          })) },
        })) },
      },
    })
    // The seeded predecessor must hydrate back to the exact golden identity.
    const hydrated = await admin.$transaction((tx) => profiles.getExact(tx, {
      productId: PRODUCT_ID,
      profileVersion: canonical.profileVersion,
    }))
    expect(hydrated).toMatchObject({
      id: PREDECESSOR_VERSION_ID,
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      versionNumber: 1,
      semanticFingerprint: PREDECESSOR_SEMANTIC_FINGERPRINT,
      effectiveAt: '2026-08-10T00:00:00.000Z',
    })
    expect(hydrated!.profile.profileFingerprint).toBe(PREDECESSOR_FINGERPRINT)
  }

  async function seedForeignTenantClaim(): Promise<{
    context: TenantTransactionContext
    claim: { jobId: string, generation: number, attemptNumber: number }
  }> {
    const tenantId = randomUUID()
    const actorId = randomUUID()
    const requestId = randomUUID()
    await admin.user.create({ data: {
      id: actorId,
      emailNormalized: `xiwei-foreign-${randomUUID()}@aivoya.local`,
      displayName: 'Xiwei foreign actor',
    } })
    await admin.tenant.create({ data: {
      id: tenantId,
      slug: `xiwei-foreign-${randomUUID().slice(0, 8)}`,
      name: 'Xiwei foreign tenant',
      createdById: actorId,
    } })
    await admin.membership.create({ data: { tenantId, userId: actorId, status: 'ACTIVE' } })
    const job = await admin.backgroundJob.create({ data: {
      tenantId,
      type: 'agent.run.v1',
      businessKey: `agent-run:${randomUUID()}`,
      requestedById: actorId,
      requestId,
      input: {},
    } })
    await admin.backgroundJob.update({
      where: { id: job.id },
      data: { status: 'RUNNING', generation: 1, attemptCount: 1, startedAt: new Date(STARTED_AT) },
    })
    await admin.jobAttempt.create({ data: {
      tenantId,
      backgroundJobId: job.id,
      generation: 1,
      attemptNumber: 1,
      workerId: 'worker-xiwei-parity-test',
      startedAt: new Date(STARTED_AT),
    } })
    return {
      context: { tenantId, actorId, requestId },
      claim: { jobId: job.id, generation: 1, attemptNumber: 1 },
    }
  }

  // -------------------------------------------------------------------------
  // Golden case readers
  // -------------------------------------------------------------------------

  function caseRoot(caseId: string): string {
    return `${FIXTURES_ROOT}/${caseId}`
  }

  async function readGoldenJson(relativePath: string): Promise<unknown> {
    return JSON.parse(await readFile(`${FIXTURES_ROOT}/${relativePath}`, 'utf8')) as unknown
  }

  async function caseInput(caseId: string): Promise<AgentSkillInput> {
    return await readGoldenJson(`${caseId}/input.json`) as AgentSkillInput
  }

  async function extractionSnapshotPortFor(caseId: string): Promise<XiweiExtractionSnapshotPort> {
    const provider = await readGoldenJson(`${caseId}/providers/${PARSE_JOB_ID}.json`) as {
      canonicalJson: {
        sourceId: string
        capturedAt: string
        modelVersion: string
        promptVersion: string
        observations: Array<Record<string, unknown>>
        segments: Array<{ segmentId: string, evidenceId: string, knowledgeVersionId: string }>
        warnings?: string[]
      }
    }
    const sourceBytes = await readFile(`${caseRoot(caseId)}/sources/product.txt`, 'utf8')
    const canonical = provider.canonicalJson
    const snapshot = createXiweiExtractionSnapshot({
      tenantId: TENANT_ID,
      productId: PRODUCT_ID,
      productFileId: PRODUCT_FILE_ID,
      parseJobId: PARSE_JOB_ID,
      sourceId: canonical.sourceId,
      sourceBytes,
      capturedAt: canonical.capturedAt,
      modelVersion: canonical.modelVersion,
      promptVersion: canonical.promptVersion,
      observations: canonical.observations,
      segments: canonical.segments,
      ...(canonical.warnings ? { warnings: canonical.warnings } : {}),
    })
    return {
      readExtractionSnapshot: async (parseJobId) => (parseJobId === PARSE_JOB_ID ? snapshot : null),
    }
  }

  // -------------------------------------------------------------------------
  // App/worker boundary helpers
  // -------------------------------------------------------------------------

  function appContext(requestId: string): TenantTransactionContext {
    return { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId }
  }

  async function createAgentRunJob(requestId: string): Promise<string> {
    return (await admin.backgroundJob.create({ data: {
      tenantId: TENANT_ID,
      type: 'agent.run.v1',
      businessKey: `agent-run:${randomUUID()}`,
      requestedById: ACTOR_ID,
      requestId,
      input: {},
    } })).id
  }

  async function claimJob(jobId: string): Promise<void> {
    await admin.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', generation: 1, attemptCount: 1, startedAt: new Date(STARTED_AT) },
    })
    await admin.jobAttempt.create({ data: {
      tenantId: TENANT_ID,
      backgroundJobId: jobId,
      generation: 1,
      attemptNumber: 1,
      workerId: 'worker-xiwei-parity-test',
      startedAt: new Date(STARTED_AT),
    } })
  }

  async function withWorkerTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }
})

// ---------------------------------------------------------------------------
// ACL: additive aivoya_worker profile grants (real-role SQL checks)
// ---------------------------------------------------------------------------

describe('Xiwei profile worker ACL', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  let app: DatabaseClient

  beforeAll(async () => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
    app = createDatabaseClient(fixture.urls.app)
  })

  afterAll(async () => {
    await Promise.all([admin.$disconnect(), worker.$disconnect(), app.$disconnect()])
  })

  it('grants worker exactly the minimum profile writes and nothing more', async () => {
    const [grants] = await worker.$queryRaw<Array<{
      headInsert: boolean
      headUpdateTable: boolean
      headDelete: boolean
      versionsInsert: boolean
      versionsUpdate: boolean
      versionsDelete: boolean
      assertionsInsert: boolean
      assertionsUpdate: boolean
      assertionsDelete: boolean
      linksInsert: boolean
      linksUpdate: boolean
      linksDelete: boolean
      runInsert: boolean
      advanceColumn: boolean
      updatedByColumn: boolean
      updatedAtColumn: boolean
      versionColumn: boolean
      createdByColumn: boolean
      productColumn: boolean
    }>>`
      SELECT
        has_table_privilege('aivoya_worker', 'product_qualification_profiles', 'INSERT') AS "headInsert",
        has_table_privilege('aivoya_worker', 'product_qualification_profiles', 'UPDATE') AS "headUpdateTable",
        has_table_privilege('aivoya_worker', 'product_qualification_profiles', 'DELETE') AS "headDelete",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_versions', 'INSERT') AS "versionsInsert",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_versions', 'UPDATE') AS "versionsUpdate",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_versions', 'DELETE') AS "versionsDelete",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_assertions', 'INSERT') AS "assertionsInsert",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_assertions', 'UPDATE') AS "assertionsUpdate",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_assertions', 'DELETE') AS "assertionsDelete",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_assertion_evidence', 'INSERT') AS "linksInsert",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_assertion_evidence', 'UPDATE') AS "linksUpdate",
        has_table_privilege('aivoya_worker', 'product_qualification_profile_assertion_evidence', 'DELETE') AS "linksDelete",
        has_table_privilege('aivoya_worker', 'agent_runs', 'INSERT') AS "runInsert",
        has_column_privilege('aivoya_worker', 'product_qualification_profiles', 'current_version_number', 'UPDATE') AS "advanceColumn",
        has_column_privilege('aivoya_worker', 'product_qualification_profiles', 'updated_by_id', 'UPDATE') AS "updatedByColumn",
        has_column_privilege('aivoya_worker', 'product_qualification_profiles', 'updated_at', 'UPDATE') AS "updatedAtColumn",
        has_column_privilege('aivoya_worker', 'product_qualification_profiles', 'version', 'UPDATE') AS "versionColumn",
        has_column_privilege('aivoya_worker', 'product_qualification_profiles', 'created_by_id', 'UPDATE') AS "createdByColumn",
        has_column_privilege('aivoya_worker', 'product_qualification_profiles', 'product_id', 'UPDATE') AS "productColumn"
    `
    expect(grants).toEqual({
      headInsert: true,
      headUpdateTable: false,
      headDelete: false,
      versionsInsert: true,
      versionsUpdate: false,
      versionsDelete: false,
      assertionsInsert: true,
      assertionsUpdate: false,
      assertionsDelete: false,
      linksInsert: true,
      linksUpdate: false,
      linksDelete: false,
      runInsert: false,
      advanceColumn: true,
      updatedByColumn: true,
      updatedAtColumn: true,
      versionColumn: true,
      createdByColumn: false,
      productColumn: false,
    })
  })

  it('denies worker UPDATE and DELETE on the immutable history tables', async () => {
    const denied = { meta: { driverAdapterError: { cause: { code: '42501' } } } }
    await expect(worker.$executeRaw`
      UPDATE product_qualification_profile_versions SET canonical_metadata = '{}'::jsonb
    `).rejects.toMatchObject(denied)
    await expect(worker.$executeRaw`
      DELETE FROM product_qualification_profile_versions
    `).rejects.toMatchObject(denied)
    await expect(worker.$executeRaw`
      UPDATE product_qualification_profile_assertions SET reason = 'mutated'
    `).rejects.toMatchObject(denied)
    await expect(worker.$executeRaw`
      DELETE FROM product_qualification_profile_assertion_evidence
    `).rejects.toMatchObject(denied)
    await expect(worker.$executeRaw`
      DELETE FROM product_qualification_profiles
    `).rejects.toMatchObject(denied)
    await expect(worker.$executeRaw`
      UPDATE product_qualification_profiles SET created_by_id = gen_random_uuid()
    `).rejects.toMatchObject(denied)
  })

  it('keeps PUBLIC revoked and the app-role matrix unchanged', async () => {
    const publicAcls = await app.$queryRaw<Array<{ relacl: string[] | null }>>`
      SELECT relacl::text[] AS relacl
      FROM pg_class
      WHERE relname IN (
        'product_qualification_profiles',
        'product_qualification_profile_versions',
        'product_qualification_profile_assertions',
        'product_qualification_profile_assertion_evidence'
      )
    `
    // `PUBLIC` is not a real role, so has_table_privilege cannot probe it;
    // a PUBLIC grant would appear in the raw ACL as an empty-grantee entry
    // (e.g. `=r/postgres`).
    expect(publicAcls).toHaveLength(4)
    for (const { relacl } of publicAcls) {
      expect((relacl ?? []).filter((entry) => entry.startsWith('='))).toEqual([])
    }

    const [appGrants] = await app.$queryRaw<Array<{
      headSelect: boolean
      headInsert: boolean
      headUpdate: boolean
      headDelete: boolean
      versionsSelect: boolean
      versionsInsert: boolean
      versionsUpdate: boolean
      versionsDelete: boolean
    }>>`
      SELECT
        has_table_privilege('aivoya_app', 'product_qualification_profiles', 'SELECT') AS "headSelect",
        has_table_privilege('aivoya_app', 'product_qualification_profiles', 'INSERT') AS "headInsert",
        has_table_privilege('aivoya_app', 'product_qualification_profiles', 'UPDATE') AS "headUpdate",
        has_table_privilege('aivoya_app', 'product_qualification_profiles', 'DELETE') AS "headDelete",
        has_table_privilege('aivoya_app', 'product_qualification_profile_versions', 'SELECT') AS "versionsSelect",
        has_table_privilege('aivoya_app', 'product_qualification_profile_versions', 'INSERT') AS "versionsInsert",
        has_table_privilege('aivoya_app', 'product_qualification_profile_versions', 'UPDATE') AS "versionsUpdate",
        has_table_privilege('aivoya_app', 'product_qualification_profile_versions', 'DELETE') AS "versionsDelete"
    `
    expect(appGrants).toEqual({
      headSelect: true,
      headInsert: true,
      headUpdate: true,
      headDelete: false,
      versionsSelect: true,
      versionsInsert: true,
      versionsUpdate: false,
      versionsDelete: false,
    })
  })

  it('exposes only the fixed owner-owned commit fence to the worker role', async () => {
    const [functionAcl] = await admin.$queryRaw<Array<{
      owner: string
      securityDefiner: boolean
      volatility: string
      config: string[] | null
      workerExecute: boolean
      appExecute: boolean
      publicExecute: boolean
    }>>`
      SELECT
        p.proowner::regrole::text AS owner,
        p.prosecdef AS "securityDefiner",
        p.provolatile::text AS volatility,
        p.proconfig AS config,
        has_function_privilege('aivoya_worker', p.oid, 'EXECUTE') AS "workerExecute",
        has_function_privilege('aivoya_app', p.oid, 'EXECUTE') AS "appExecute",
        has_function_privilege('public', p.oid, 'EXECUTE') AS "publicExecute"
      FROM pg_proc AS p
      JOIN pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app_private'
        AND p.proname = 'agent_job_execution_fence'
        AND p.proargtypes::text = '2950 23 23'
    `
    expect(functionAcl).toMatchObject({
      owner: 'aivoya_owner',
      securityDefiner: true,
      volatility: 'v',
      workerExecute: true,
      appExecute: false,
      publicExecute: false,
    })
    expect(functionAcl?.config ?? []).toContain('search_path=pg_catalog, public')

    // The worker can invoke the narrow function (a missing row is a normal
    // empty claim, not a privilege error); the app role cannot invoke it.
    await expect(worker.$queryRaw`
      SELECT * FROM app_private.agent_job_execution_fence(
        ${randomUUID()}::uuid, 1, 1
      )
    `).resolves.toEqual([])
    await expect(app.$queryRaw`
      SELECT * FROM app_private.agent_job_execution_fence(
        ${randomUUID()}::uuid, 1, 1
      )
    `).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { code: '42501' } } } })
  })

  it('exposes only the exact artifact read fence to the worker role', async () => {
    const [functionAcl] = await admin.$queryRaw<Array<{
      owner: string
      securityDefiner: boolean
      volatility: string
      config: string[] | null
      workerExecute: boolean
      appExecute: boolean
      publicExecute: boolean
    }>>`
      SELECT
        p.proowner::regrole::text AS owner,
        p.prosecdef AS "securityDefiner",
        p.provolatile::text AS volatility,
        p.proconfig AS config,
        has_function_privilege('aivoya_worker', p.oid, 'EXECUTE') AS "workerExecute",
        has_function_privilege('aivoya_app', p.oid, 'EXECUTE') AS "appExecute",
        has_function_privilege('public', p.oid, 'EXECUTE') AS "publicExecute"
      FROM pg_proc AS p
      JOIN pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app_private'
        AND p.proname = 'agent_artifact_read_fence'
        AND p.proargtypes::text = '2950 2950'
    `
    expect(functionAcl).toMatchObject({
      owner: 'aivoya_owner',
      securityDefiner: true,
      volatility: 'v',
      workerExecute: true,
      appExecute: false,
      publicExecute: false,
    })
    expect(functionAcl?.config ?? []).toContain('search_path=pg_catalog, public')
    await expect(worker.$queryRaw`
      SELECT * FROM app_private.agent_artifact_read_fence(
        ${randomUUID()}::uuid, ${TENANT_ID}::uuid
      )
    `).resolves.toEqual([])
    await expect(app.$queryRaw`
      SELECT * FROM app_private.agent_artifact_read_fence(
        ${randomUUID()}::uuid, ${TENANT_ID}::uuid
      )
    `).rejects.toMatchObject({ meta: { driverAdapterError: { cause: { code: '42501' } } } })
  })

  it('keeps append-only triggers and forced RLS in place after the grant migration', async () => {
    const tableSecurity = await admin.$queryRaw<Array<{
      relrowsecurity: boolean
      relforcerowsecurity: boolean
    }>>`
      SELECT relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN (
        'product_qualification_profiles',
        'product_qualification_profile_versions',
        'product_qualification_profile_assertions',
        'product_qualification_profile_assertion_evidence'
      )
    `
    expect(tableSecurity).toHaveLength(4)
    expect(tableSecurity.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true)

    const triggers = await admin.$queryRaw<Array<{ tgname: string }>>`
      SELECT tgname FROM pg_trigger
      WHERE tgname IN (
        'product_qualification_profile_versions_append_only',
        'product_qualification_profile_assertions_append_only',
        'product_qualification_profile_assertion_evidence_append_only'
      )
    `
    expect(triggers).toHaveLength(3)
  })
})

function rewriteRunIdentity(
  input: AgentSkillInput,
  agentRunId: string,
  skillRunId: string,
  idempotencyKey: string,
  agentId?: 'xiwei' | 'guanlan',
): AgentSkillInput {
  const rewritten = structuredClone(input)
  if (agentId) rewritten.context.agentId = agentId
  rewritten.context.agentRunId = agentRunId
  rewritten.context.skillRunId = skillRunId
  rewritten.context.idempotencyKey = idempotencyKey
  return rewritten
}

function findBundleRefs(input: AgentSkillInput): GoldenBundleRef[] {
  const data = input.data as { evidenceBundle?: GoldenBundleRef, evidenceBundles?: GoldenBundleRef[] }
  return [...(data.evidenceBundle ? [data.evidenceBundle] : []), ...(data.evidenceBundles ?? [])]
}
