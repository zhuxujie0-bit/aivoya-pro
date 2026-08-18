import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  FileCaseReader,
  expectPortableDatabaseParity,
  type PortableArtifactIdentity,
  type PortableResolvedArtifact,
} from '@aivoya/agent-portable-runtime'
import { createGuanlanPortableModule } from '@aivoya/buyer-qualification'
import { computeAgentCanonicalFingerprint, type AgentEvidenceRef, type AgentSkillInput } from '@aivoya/contracts'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { GuanlanMarketArtifactStore, type GuanlanEvidenceLineageEntry } from '../market/guanlan-market-artifact-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction } from '../tenant-transaction.js'
import { AgentRunStore, computeAgentArtifactFingerprint } from './agent-run-store.js'
import {
  GuanlanMarketRuntime,
  type GuanlanDeclaredProducer,
  type GuanlanProducerBindingPort,
} from './guanlan-market-runtime.js'

const ROOT = fileURLToPath(new URL('../../../buyer-qualification/test/fixtures/guanlan-portable', import.meta.url))
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333'
const STARTED_AT = '2026-08-14T09:00:00.000Z'
const COMPLETED_AT = '2026-08-14T09:00:01.000Z'

const CASES = [
  'research-completed', 'research-needs-review', 'research-stopped', 'research-failed',
  'design-completed', 'design-needs-review', 'design-stopped', 'design-failed',
  'monitor-completed', 'monitor-needs-review', 'monitor-stopped', 'monitor-failed',
] as const

class FailingAgentRunStore extends AgentRunStore {
  constructor(private readonly stage: 'after-domain' | 'after-artifact' | 'after-finish-skill') { super() }

  override async appendArtifact(...args: Parameters<AgentRunStore['appendArtifact']>): ReturnType<AgentRunStore['appendArtifact']> {
    if (this.stage === 'after-domain') throw new Error('INJECT_AFTER_DOMAIN')
    const result = await super.appendArtifact(...args)
    if (this.stage === 'after-artifact') throw new Error('INJECT_AFTER_ARTIFACT')
    return result
  }

  override async finishSkillRun(...args: Parameters<AgentRunStore['finishSkillRun']>): ReturnType<AgentRunStore['finishSkillRun']> {
    const result = await super.finishSkillRun(...args)
    if (this.stage === 'after-finish-skill') throw new Error('INJECT_AFTER_FINISH_SKILL')
    return result
  }
}

describe('GuanlanMarketRuntime PostgreSQL parity', () => {
  let admin: DatabaseClient
  let worker: DatabaseClient
  const runs = new AgentRunStore()
  const market = new GuanlanMarketArtifactStore()
  const module = createGuanlanPortableModule()
  let bindings: Map<string, GuanlanDeclaredProducer>

  beforeAll(() => {
    const fixture = getPostgres16Fixture()
    admin = fixture.createAdminClient()
    worker = createDatabaseClient(fixture.urls.worker)
  })

  afterEach(async () => restoreSystemActor(admin))

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  beforeEach(async () => {
    bindings = new Map()
    await admin.$executeRawUnsafe('TRUNCATE TABLE tenants, users CASCADE')
    await admin.user.create({ data: { id: ACTOR_ID, emailNormalized: `guanlan-${randomUUID()}@example.test`, displayName: 'Guanlan Actor' } })
    await admin.tenant.create({ data: { id: TENANT_ID, slug: `guanlan-${randomUUID().slice(0, 8)}`, name: 'Guanlan', createdById: ACTOR_ID } })
    await admin.membership.create({ data: { tenantId: TENANT_ID, userId: ACTOR_ID } })
    await admin.product.create({ data: { id: PRODUCT_ID, tenantId: TENANT_ID, name: 'Industrial filtration system', createdById: ACTOR_ID, updatedById: ACTOR_ID } })
  })

  it.each(CASES)('%s: matches File result, artifacts, evidence and domain semantics', async (caseId) => {
    const snapshot = await FileCaseReader.open(`${ROOT}/${caseId}`)
    const filePrepared = await module.prepare(
      structuredClone(snapshot.input.context),
      structuredClone(snapshot.input),
      snapshot.ports,
      { agentId: 'guanlan', skillId: snapshot.manifest.skillId },
    )
    await seedInputs(snapshot.input, snapshot.ports)
    const current = await seedCurrentRun(snapshot.input)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })
    const outcome = await runtime.executeClaimedRun({
      claim: current.claim,
      agentRunId: current.agentRunId,
      skillRunId: current.skillRunId,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })

    expectPortableDatabaseParity(filePrepared, outcome.prepared)
    expect(outcome.prepared.result.status).toBe(filePrepared.result.status)
    const expectedDomain = filePrepared.domainMutations.length
    expect(await admin.guanlanMarketBriefVersion.count({ where: { agentRunId: current.agentRunId } }))
      .toBe(expectedDomain && filePrepared.domainMutations[0]?.domainType === 'market-brief' ? 1 : 0)
    expect(await admin.guanlanBuyerSearchStrategyVersion.count({ where: { agentRunId: current.agentRunId } }))
      .toBe(expectedDomain && filePrepared.domainMutations[0]?.domainType === 'buyer-search-strategy' ? 1 : 0)
    if (caseId === 'monitor-needs-review') {
      expect(outcome.prepared.artifacts.map((artifact) => artifact.artifactType)).toEqual(['market_signal_change_proposal'])
      expect(outcome.storage.domainRowId).toBeUndefined()
    }
    if (caseId === 'monitor-completed') {
      expect(outcome.prepared.artifacts).toHaveLength(0)
      expect(outcome.prepared.result.nextHandoffs).toHaveLength(0)
    }
  })

  it('rejects changed independent evidence before any Agent output is committed', async () => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports)
    const current = await seedCurrentRun(snapshot.input)
    const first = ((snapshot.input.data as { evidenceRefs: AgentEvidenceRef[] }).evidenceRefs[0])!
    await admin.$executeRawUnsafe('ALTER TABLE guanlan_market_evidence DISABLE TRIGGER guanlan_market_evidence_append_only')
    await admin.guanlanMarketEvidence.update({
      where: { tenantId_evidenceId: { tenantId: TENANT_ID, evidenceId: first.id } },
      data: { canonicalJson: { ...first, claim: 'tampered' } },
    })
    await admin.$executeRawUnsafe('ALTER TABLE guanlan_market_evidence ENABLE TRIGGER guanlan_market_evidence_append_only')
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })
    await expect(runtime.executeClaimedRun({ claim: current.claim, agentRunId: current.agentRunId, skillRunId: current.skillRunId, startedAt: STARTED_AT, completedAt: COMPLETED_AT }))
      .rejects.toMatchObject({ code: 'GUANLAN_MARKET_BINDING_MISMATCH' })
    expect(await admin.agentSkillRun.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
  })

  it('rejects a declared producer whose exact Agent run identity does not match', async () => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports)
    const profileArtifact = (snapshot.input.data as { profileArtifact: PortableArtifactIdentity }).profileArtifact
    const binding = bindings.get(profileArtifact.artifactId)!
    bindings.set(profileArtifact.artifactId, { ...binding, agentRunId: randomUUID() })
    const current = await seedCurrentRun(snapshot.input)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })

    await expect(runtime.executeClaimedRun({
      claim: current.claim,
      agentRunId: current.agentRunId,
      skillRunId: current.skillRunId,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_GUANLAN_BINDING_MISMATCH' })
    expect(await admin.agentSkillRun.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
  })

  it('replays the same completed run without duplicating domain or Agent artifacts', async () => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports)
    const current = await seedCurrentRun(snapshot.input)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })
    const execution = { claim: current.claim, agentRunId: current.agentRunId, skillRunId: current.skillRunId, startedAt: STARTED_AT, completedAt: COMPLETED_AT }
    const first = await runtime.executeClaimedRun(execution)
    const replay = await runtime.executeClaimedRun(execution)
    expect(first.storage.domainReplayed).toBe(false)
    expect(replay.storage.domainReplayed).toBe(true)
    expect(replay.storage.artifactsReplayed).toBe(true)
    expect(await admin.guanlanMarketBriefVersion.count({ where: { agentRunId: current.agentRunId } })).toBe(1)
    expect(await admin.agentArtifact.count({ where: { agentRunId: current.agentRunId } })).toBe(2)
  })

  it.each(['after-domain', 'after-artifact', 'after-finish-skill'] as const)('%s failure rolls back domain, artifact and Skill terminal writes', async (stage) => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports)
    const current = await seedCurrentRun(snapshot.input)
    const failing = new FailingAgentRunStore(stage)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs: failing })
    await expect(runtime.executeClaimedRun({ claim: current.claim, agentRunId: current.agentRunId, skillRunId: current.skillRunId, startedAt: STARTED_AT, completedAt: COMPLETED_AT })).rejects.toThrow(`INJECT_${stage.replaceAll('-', '_').toUpperCase()}`)
    expect(await admin.guanlanMarketBriefVersion.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.agentSkillRun.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect((await admin.agentRun.findUniqueOrThrow({ where: { id: current.agentRunId } })).status).toBe('running')
  })

  it.each(['needs_review', 'stopped', 'failed'] as const)('rejects an upstream artifact whose producer run is %s', async (terminal) => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports, { terminal })
    const current = await seedCurrentRun(snapshot.input)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })

    await expect(runtime.executeClaimedRun({
      claim: current.claim,
      agentRunId: current.agentRunId,
      skillRunId: current.skillRunId,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_GUANLAN_BINDING_MISMATCH' })
    expect(await admin.agentSkillRun.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.guanlanMarketBriefVersion.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
  })

  it('rejects an upstream draft artifact of a completed producer', async () => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports, { artifactStatus: 'draft' })
    const current = await seedCurrentRun(snapshot.input)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })

    await expect(runtime.executeClaimedRun({
      claim: current.claim,
      agentRunId: current.agentRunId,
      skillRunId: current.skillRunId,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })).rejects.toMatchObject({ code: 'POSTGRES_GUANLAN_BINDING_MISMATCH' })
    expect(await admin.agentSkillRun.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
    expect(await admin.agentArtifact.count({ where: { agentRunId: current.agentRunId } })).toBe(0)
  })

  it('commits the domain row and secondary AgentArtifact with byte-identical identity', async () => {
    const snapshot = await FileCaseReader.open(`${ROOT}/research-completed`)
    await seedInputs(snapshot.input, snapshot.ports)
    const current = await seedCurrentRun(snapshot.input)
    const runtime = new GuanlanMarketRuntime({ prisma: worker, producers: producerPort(), market, runs })
    const outcome = await runtime.executeClaimedRun({
      claim: current.claim,
      agentRunId: current.agentRunId,
      skillRunId: current.skillRunId,
      startedAt: STARTED_AT,
      completedAt: COMPLETED_AT,
    })

    const preparedArtifact = outcome.prepared.artifacts.find((artifact) => artifact.artifactType === 'market_brief')!
    const brief = await admin.guanlanMarketBriefVersion.findFirstOrThrow({ where: { agentRunId: current.agentRunId } })
    const artifacts = await admin.agentArtifact.findMany({
      where: { tenantId: TENANT_ID, agentRunId: current.agentRunId, artifactType: 'market_brief' },
      include: { evidence: { orderBy: { evidenceId: 'asc' } } },
    })
    expect(artifacts).toHaveLength(1)
    const artifact = artifacts[0]!
    expect({
      artifactKey: artifact.artifactKey,
      artifactVersion: artifact.artifactVersion,
      artifactType: artifact.artifactType,
      schemaVersion: artifact.schemaVersion,
      nativeFingerprint: artifact.nativeFingerprint,
      contentFingerprint: artifact.contentFingerprint,
      status: artifact.status,
    }).toEqual({
      artifactKey: preparedArtifact.artifactId,
      artifactVersion: preparedArtifact.version,
      artifactType: preparedArtifact.artifactType,
      schemaVersion: preparedArtifact.schemaVersion,
      nativeFingerprint: preparedArtifact.fingerprint,
      contentFingerprint: computeAgentCanonicalFingerprint(preparedArtifact.canonicalJson),
      status: 'final',
    })
    expect(brief.id).toBe(outcome.storage.domainRowId)
    expect({
      tenantId: brief.tenantId,
      productId: brief.productId,
      briefVersion: brief.briefVersion,
      schemaVersion: brief.schemaVersion,
      nativeFingerprint: brief.nativeFingerprint,
      contentFingerprint: brief.contentFingerprint,
      agentRunId: brief.agentRunId,
      agentSkillRunId: brief.agentSkillRunId,
    }).toEqual({
      tenantId: TENANT_ID,
      productId: preparedArtifact.entityId,
      briefVersion: artifact.artifactVersion,
      schemaVersion: artifact.schemaVersion,
      nativeFingerprint: artifact.nativeFingerprint,
      contentFingerprint: artifact.contentFingerprint,
      agentRunId: artifact.agentRunId,
      agentSkillRunId: artifact.agentSkillRunId,
    })
    expect(brief.canonicalJson).toEqual(artifact.canonicalJson)
    const lineage = brief.evidenceLineage as unknown as GuanlanEvidenceLineageEntry[]
    expect(lineage.map((entry) => entry.evidenceId).sort()).toEqual(artifact.evidence.map((entry) => entry.evidenceId).sort())
    const run = await admin.agentRun.findUniqueOrThrow({ where: { id: current.agentRunId } })
    const skillRun = await admin.agentSkillRun.findUniqueOrThrow({ where: { id: current.skillRunId } })
    expect(run.status).toBe('completed')
    expect(skillRun.status).toBe('completed')
  })

  function producerPort(): GuanlanProducerBindingPort {
    return { resolveProducer: async (identity) => bindings.get(identity.artifactId) ?? null }
  }

  async function seedInputs(input: AgentSkillInput, ports: { readArtifact(identity: PortableArtifactIdentity): Promise<PortableResolvedArtifact>; readEvidence(id: string): Promise<AgentEvidenceRef> }, producerOptions?: ProducerSeedOptions): Promise<void> {
    const data = input.data as {
      profileArtifact: PortableArtifactIdentity
      marketBriefArtifact?: PortableArtifactIdentity
      strategyArtifact?: PortableArtifactIdentity
      evidenceRefs: AgentEvidenceRef[]
    }
    const identities = [data.profileArtifact, ...(data.marketBriefArtifact ? [data.marketBriefArtifact] : []), ...(data.strategyArtifact ? [data.strategyArtifact] : [])]
    const artifacts: Array<{ identity: PortableArtifactIdentity; resolved: PortableResolvedArtifact; refs: AgentEvidenceRef[] }> = []
    const refs = new Map(data.evidenceRefs.map((ref) => [ref.id, ref]))
    for (const identity of identities) {
      const resolved = await ports.readArtifact(identity)
      const artifactRefs: AgentEvidenceRef[] = []
      for (const id of resolved.evidenceIds) {
        const ref = await ports.readEvidence(id)
        refs.set(id, ref)
        artifactRefs.push(ref)
      }
      artifacts.push({ identity, resolved, refs: artifactRefs })
    }
    await withWorker(async (tx) => {
      for (const ref of refs.values()) await market.appendEvidence(tx, { evidence: ref })
    })

    const profile = artifacts.find((entry) => entry.identity.artifactType === 'product_qualification_profile_ref')!
    await seedProfileRow(profile.resolved.canonicalJson)
    let briefDomainRowId: string | undefined
    for (const entry of artifacts) {
      if (entry.identity.artifactType === 'product_qualification_profile_ref') {
        await seedProducer(entry, 'xiwei', 'xiwei/build-product-profile', undefined, producerOptions)
      } else if (entry.identity.artifactType === 'market_brief') {
        const saved = await seedProducer(entry, 'guanlan', 'guanlan/research-target-market', async (tx, origin) => {
          const profileVersionId = (profile.resolved.canonicalJson as { profileVersionId: string }).profileVersionId
          const created = await market.appendMarketBrief(tx, {
            tenantId: TENANT_ID, productId: PRODUCT_ID, profileVersionId,
            agentRunId: origin.agentRunId, agentSkillRunId: origin.skillRunId,
            briefVersion: entry.identity.version, schemaVersion: entry.identity.schemaVersion,
            nativeFingerprint: entry.identity.fingerprint, contentFingerprint: entry.identity.contentFingerprint,
            canonicalJson: entry.resolved.canonicalJson,
            evidenceLineage: await evidenceLineage(tx, entry.resolved.evidenceIds),
          })
          briefDomainRowId = created.row.id
          return created.row.id
        })
        briefDomainRowId = saved.domainRowId
      } else {
        await seedProducer(entry, 'guanlan', 'guanlan/design-buyer-search', async (tx, origin) => {
          if (!briefDomainRowId) throw new Error('brief seed missing')
          const created = await market.appendBuyerSearchStrategy(tx, {
            tenantId: TENANT_ID, productId: PRODUCT_ID,
            profileVersionId: (profile.resolved.canonicalJson as { profileVersionId: string }).profileVersionId,
            marketBriefVersionId: briefDomainRowId,
            agentRunId: origin.agentRunId, agentSkillRunId: origin.skillRunId,
            strategyVersion: entry.identity.version, schemaVersion: entry.identity.schemaVersion,
            nativeFingerprint: entry.identity.fingerprint, contentFingerprint: entry.identity.contentFingerprint,
            canonicalJson: entry.resolved.canonicalJson,
            evidenceLineage: await evidenceLineage(tx, entry.resolved.evidenceIds),
          })
          return created.row.id
        })
      }
    }
  }

  async function seedProfileRow(canonical: Record<string, unknown>): Promise<void> {
    const profileVersionId = canonical.profileVersionId as string
    if (await admin.productQualificationProfileVersion.findUnique({ where: { id: profileVersionId } })) return
    const head = await admin.productQualificationProfile.create({ data: { tenantId: TENANT_ID, productId: PRODUCT_ID, currentVersionNumber: 1, createdById: ACTOR_ID, updatedById: ACTOR_ID } })
    await admin.productQualificationProfileVersion.create({ data: {
      id: profileVersionId, tenantId: TENANT_ID, profileId: head.id, productId: PRODUCT_ID, versionNumber: 1,
      profileVersion: canonical.profileVersion as string, profileFingerprint: canonical.profileFingerprint as string,
      semanticFingerprint: canonical.semanticFingerprint as string, schemaVersion: 'product-qualification-profile-v2-2/1',
      effectiveAt: new Date(canonical.effectiveAt as string), canonicalMetadata: {}, evidenceRefs: canonical.evidenceRefs as Prisma.InputJsonValue,
      unstructuredEvidenceRefs: [], createdById: ACTOR_ID,
    } })
  }

  interface ProducerSeedOptions {
    readonly terminal?: 'completed' | 'needs_review' | 'stopped' | 'failed'
    readonly artifactStatus?: string
  }

  async function seedProducer(
    entry: { identity: PortableArtifactIdentity; resolved: PortableResolvedArtifact; refs: AgentEvidenceRef[] },
    agentId: 'xiwei' | 'guanlan',
    skillId: 'xiwei/build-product-profile' | 'guanlan/research-target-market' | 'guanlan/design-buyer-search',
    beforeArtifact?: (tx: Prisma.TransactionClient, origin: { agentRunId: string; skillRunId: string }) => Promise<string>,
    options?: ProducerSeedOptions,
  ): Promise<{ domainRowId?: string }> {
    const agentRunId = randomUUID()
    const skillRunId = randomUUID()
    const requestId = randomUUID()
    const job = await admin.backgroundJob.create({ data: { tenantId: TENANT_ID, type: 'agent.run.v1', businessKey: `producer:${randomUUID()}`, requestedById: ACTOR_ID, requestId, input: {} } })
    const context = { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId }
    const producerInput = rewriteInput({
      context: {
        tenantId: TENANT_ID, actorId: ACTOR_ID, agentId, agentRunId, skillRunId,
        productProfileVersion: 'profile/2', productProfileFingerprint: (entry.resolved.canonicalJson.productProfileFingerprint ?? entry.resolved.canonicalJson.profileFingerprint) as string,
        idempotencyKey: `producer-${randomUUID()}`, asOf: STARTED_AT,
      },
      data: { operation: 'producer-seed' }, evidenceRefs: [],
    } as AgentSkillInput, agentRunId, skillRunId, agentId)
    await withTenantTransaction(context, (tx) => runs.createRun(tx, context, { agentRunId, agentId, contractVersion: 'producer/1', schemaVersion: 'agent-portable-case/1', idempotencyKey: producerInput.context.idempotencyKey, backgroundJobId: job.id, input: producerInput }))
    let domainRowId: string | undefined
    await withWorker(async (tx) => {
      await runs.startSkillRun(tx, context, { agentRunId, skillRunId, skillId, skillVersion: 'producer/1', attempt: 1, input: producerInput, startedAt: STARTED_AT })
      domainRowId = await beforeArtifact?.(tx, { agentRunId, skillRunId })
      const appended = await runs.appendArtifact(tx, context, {
        artifactId: randomUUID(), agentRunId, skillRunId, artifactKey: entry.identity.artifactId,
        artifactType: entry.identity.artifactType, artifactVersion: entry.identity.version,
        schemaVersion: entry.identity.schemaVersion, status: options?.artifactStatus ?? 'final', canonicalJson: entry.resolved.canonicalJson,
        nativeFingerprint: entry.identity.fingerprint, evidenceRefs: entry.refs,
      })
      expect(computeAgentArtifactFingerprint(entry.resolved.canonicalJson)).toBe(entry.identity.contentFingerprint)
      bindings.set(entry.identity.artifactId, { artifactRowId: appended.artifactId, agentRunId, agentSkillRunId: skillRunId, contentFingerprint: entry.identity.contentFingerprint, ...(domainRowId ? { domainRowId } : {}) })
      const terminal = options?.terminal ?? 'completed'
      await runs.finishSkillRun(tx, context, { agentRunId, skillRunId, result: { status: terminal, skillId, data: { kind: 'producer_seed' }, evidenceRefs: terminal === 'failed' ? [] : entry.refs, ...(terminal === 'failed' ? { error: { code: 'SEED_FAILED', message: 'seeded failure', retryable: false } } : {}), telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'seed/1', promptVersion: 'seed/1' }, nextHandoffs: [] }, completedAt: COMPLETED_AT })
      await runs.finishRun(tx, context, { agentRunId, status: terminal, completedAt: COMPLETED_AT })
    })
    return { ...(domainRowId ? { domainRowId } : {}) }
  }

  async function seedCurrentRun(input: AgentSkillInput) {
    const agentRunId = randomUUID()
    const skillRunId = randomUUID()
    const requestId = randomUUID()
    const job = await admin.backgroundJob.create({ data: { tenantId: TENANT_ID, type: 'agent.run.v1', businessKey: `current:${randomUUID()}`, requestedById: ACTOR_ID, requestId, input: {} } })
    const rewritten = rewriteInput(input, agentRunId, skillRunId, 'guanlan')
    rewritten.context.idempotencyKey = `current-${randomUUID()}`
    const context = { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId }
    await withTenantTransaction(context, (tx) => runs.createRun(tx, context, { agentRunId, agentId: 'guanlan', contractVersion: 'guanlan-portable/1', schemaVersion: 'agent-portable-case/1', idempotencyKey: rewritten.context.idempotencyKey, backgroundJobId: job.id, input: rewritten }))
    await admin.backgroundJob.update({ where: { id: job.id }, data: { status: 'RUNNING', generation: 1, attemptCount: 1, startedAt: new Date(STARTED_AT) } })
    await admin.jobAttempt.create({ data: { tenantId: TENANT_ID, backgroundJobId: job.id, generation: 1, attemptNumber: 1, workerId: 'guanlan-pg-test', startedAt: new Date(STARTED_AT) } })
    return { agentRunId, skillRunId, claim: { jobId: job.id, generation: 1, attemptNumber: 1 } }
  }

  function rewriteInput(input: AgentSkillInput, agentRunId: string, skillRunId: string, agentId: 'xiwei' | 'guanlan'): AgentSkillInput {
    const clone = structuredClone(input)
    clone.context.agentRunId = agentRunId
    clone.context.skillRunId = skillRunId
    clone.context.agentId = agentId
    return clone
  }

  async function evidenceLineage(tx: Prisma.TransactionClient, ids: readonly string[]): Promise<GuanlanEvidenceLineageEntry[]> {
    return Promise.all(ids.map(async (evidenceId) => {
      const stored = await market.readEvidence(tx, TENANT_ID, evidenceId)
      return { evidenceRowId: stored.id, evidenceId, evidenceFingerprint: stored.evidenceFingerprint }
    }))
  }

  async function withWorker<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${TENANT_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ACTOR_ID}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`
      return callback(tx)
    })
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
