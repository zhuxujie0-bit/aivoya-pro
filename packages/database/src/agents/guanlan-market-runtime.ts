import { isDeepStrictEqual } from 'node:util'

import {
  computeAgentCanonicalFingerprint,
  agentSkillInputSchema,
  guanlanPortableDataSchema,
  guanlanSkillResultSchema,
  type AgentEvidenceRef,
  type AgentSkillInput,
  type GuanlanPortableData,
} from '@aivoya/contracts'
import {
  type PortableAgentModule,
  type PortableArtifactIdentity,
  type PortableReadPorts,
  type PortableResolvedArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import { createGuanlanPortableModule } from '@aivoya/buyer-qualification'

import type { DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import {
  agentArtifactEvidenceRowToRef,
  GuanlanMarketArtifactStore,
  type GuanlanEvidenceLineageEntry,
  type GuanlanMarketProducerIdentity,
} from '../market/guanlan-market-artifact-store.js'
import { AgentRunStore } from './agent-run-store.js'
import {
  PortableAgentExecutionStore,
  PortableAgentExecutionStoreError,
  type PortableClaimedRunExecution,
} from './portable-agent-execution-store-legacy.js'

type Tx = Prisma.TransactionClient

export type GuanlanMarketRuntimeErrorCode =
  | 'POSTGRES_GUANLAN_INPUT_INVALID'
  | 'POSTGRES_GUANLAN_PRODUCER_NOT_FOUND'
  | 'POSTGRES_GUANLAN_BINDING_MISMATCH'
  | 'POSTGRES_GUANLAN_EVIDENCE_NOT_FOUND'
  | 'POSTGRES_GUANLAN_PREPARED_INVALID'
  | 'POSTGRES_GUANLAN_RUN_MISMATCH'
  | 'POSTGRES_GUANLAN_CLAIM_MISMATCH'

export class GuanlanMarketRuntimeError extends Error {
  constructor(readonly code: GuanlanMarketRuntimeErrorCode, message: string) {
    super(message)
    this.name = 'GuanlanMarketRuntimeError'
  }
}

function fail(code: GuanlanMarketRuntimeErrorCode, message: string): never {
  throw new GuanlanMarketRuntimeError(code, message)
}

export interface GuanlanDeclaredProducer extends GuanlanMarketProducerIdentity {
  readonly domainRowId?: string
}

/** Explicit test/worker boundary: logical artifact identity never selects a DB row. */
export interface GuanlanProducerBindingPort {
  resolveProducer(identity: PortableArtifactIdentity): Promise<GuanlanDeclaredProducer | null>
}

export function reconstructGuanlanSkillInput(
  snapshot: unknown,
  identity: { readonly agentRunId: string; readonly skillRunId: string },
): AgentSkillInput {
  const source = (typeof snapshot === 'object' && snapshot !== null ? snapshot : {}) as {
    context?: unknown
    data?: unknown
    evidenceRefs?: unknown
  }
  const context = (typeof source.context === 'object' && source.context !== null ? source.context : {}) as Record<string, unknown>
  const parsed = agentSkillInputSchema.safeParse({
    context: {
      ...context,
      agentRunId: identity.agentRunId,
      skillRunId: identity.skillRunId,
      idempotencyKey: 'guanlan-postgres-worker/1',
    },
    data: source.data,
    evidenceRefs: source.evidenceRefs,
  })
  if (!parsed.success) fail('POSTGRES_GUANLAN_INPUT_INVALID', 'persisted Guanlan safe input cannot be reconstructed')
  return parsed.data
}

const SKILL_BY_OPERATION = {
  'research-target-market': 'guanlan/research-target-market',
  'design-buyer-search': 'guanlan/design-buyer-search',
  'monitor-market-signals': 'guanlan/monitor-market-signals',
} as const

class GuanlanPostgresReadPorts implements PortableReadPorts {
  constructor(
    private readonly artifacts: ReadonlyMap<string, PortableResolvedArtifact>,
    private readonly evidence: ReadonlyMap<string, AgentEvidenceRef>,
  ) {}

  async readArtifact(identity: PortableArtifactIdentity): Promise<PortableResolvedArtifact> {
    const artifact = this.artifacts.get(identity.artifactId)
    if (!artifact || !isDeepStrictEqual(artifact.identity, identity)) {
      fail('POSTGRES_GUANLAN_PRODUCER_NOT_FOUND', 'artifact is not bound to the exact declared producer')
    }
    return structuredClone(artifact)
  }

  async readEvidence(evidenceId: string): Promise<AgentEvidenceRef> {
    const ref = this.evidence.get(evidenceId)
    if (!ref) fail('POSTGRES_GUANLAN_EVIDENCE_NOT_FOUND', 'evidence is not persisted in the independent market evidence store')
    return structuredClone(ref)
  }

  async readSource(): Promise<Uint8Array> {
    return fail('POSTGRES_GUANLAN_PRODUCER_NOT_FOUND', 'Guanlan PostgreSQL adapter has no source-byte read capability')
  }

  async readProviderFixture(): Promise<Record<string, unknown>> {
    return fail('POSTGRES_GUANLAN_PRODUCER_NOT_FOUND', 'Guanlan PostgreSQL adapter does not activate providers')
  }
}

export interface GuanlanMarketRuntimeStorage {
  readonly skillRunReplayed: boolean
  readonly primaryArtifactId: string
  readonly artifactRowIds: Readonly<Record<string, string>>
  readonly artifactsReplayed: boolean
  readonly domainRowId?: string
  readonly domainReplayed?: boolean
}

export interface GuanlanMarketRuntimeOutcome {
  readonly prepared: PreparedAgentExecution
  readonly storage: GuanlanMarketRuntimeStorage
}

export interface GuanlanMarketRuntimeOptions {
  readonly prisma: DatabaseClient
  readonly producers: GuanlanProducerBindingPort
  readonly module?: PortableAgentModule
  readonly runs?: AgentRunStore
  readonly market?: GuanlanMarketArtifactStore
}

export class GuanlanMarketRuntime {
  private readonly producers: GuanlanProducerBindingPort
  private readonly market: GuanlanMarketArtifactStore
  private readonly executions: PortableAgentExecutionStore<{ rowId: string; replayed: boolean }>

  constructor(options: GuanlanMarketRuntimeOptions) {
    this.producers = options.producers
    this.market = options.market ?? new GuanlanMarketArtifactStore()
    this.executions = new PortableAgentExecutionStore({
      prisma: options.prisma,
      runs: options.runs ?? new AgentRunStore(),
      module: options.module ?? createGuanlanPortableModule(),
      adapter: {
        reconstructInput: reconstructGuanlanSkillInput,
        resolveSkillId: (input) => {
          const operation = (input.data as { operation?: unknown }).operation
          if (operation !== 'research-target-market' && operation !== 'design-buyer-search' && operation !== 'monitor-market-signals') {
            return fail('POSTGRES_GUANLAN_INPUT_INVALID', 'persisted Guanlan operation is unsupported')
          }
          return SKILL_BY_OPERATION[operation]
        },
        buildReadPorts: (tx, context, input) => this.buildReadPorts(tx, context.tenantId, input),
        validatePrepared: (context, input, prepared) => this.validatePrepared(context.tenantId, input, prepared),
        commitDomainMutations: (tx, context, input, prepared) => this.commitDomain(tx, context.tenantId, input, prepared),
      },
    })
  }

  async executeClaimedRun(execution: PortableClaimedRunExecution): Promise<GuanlanMarketRuntimeOutcome> {
    try {
      const outcome = await this.executions.executeClaimedRun(execution)
      return {
        prepared: outcome.prepared,
        storage: {
          skillRunReplayed: outcome.storage.skillRunReplayed,
          primaryArtifactId: outcome.storage.primaryArtifactId,
          artifactRowIds: outcome.storage.artifactRowIds,
          artifactsReplayed: outcome.storage.artifactsReplayed,
          ...(outcome.storage.domain ? {
            domainRowId: outcome.storage.domain.rowId,
            domainReplayed: outcome.storage.domain.replayed,
          } : {}),
        },
      }
    } catch (error) {
      if (!(error instanceof PortableAgentExecutionStoreError)) throw error
      if (error.code === 'PORTABLE_EXECUTION_RUN_MISMATCH') fail('POSTGRES_GUANLAN_RUN_MISMATCH', error.message)
      if (error.code === 'PORTABLE_EXECUTION_CLAIM_MISMATCH') fail('POSTGRES_GUANLAN_CLAIM_MISMATCH', error.message)
      fail('POSTGRES_GUANLAN_PREPARED_INVALID', error.message)
    }
  }

  private async buildReadPorts(tx: Tx, tenantId: string, input: AgentSkillInput): Promise<PortableReadPorts> {
    const parsedData = guanlanPortableDataSchema.safeParse(input.data)
    // Invalid strict Guanlan data is a deterministic business failure inside
    // the accepted module and performs no reads. Supplying closed empty ports
    // lets that module persist the same failed receipt as File execution.
    if (!parsedData.success) return new GuanlanPostgresReadPorts(new Map(), new Map())
    const data = parsedData.data
    const identities: PortableArtifactIdentity[] = [data.profileArtifact]
    if (data.operation === 'design-buyer-search' || data.operation === 'monitor-market-signals') identities.push(data.marketBriefArtifact)
    if (data.operation === 'monitor-market-signals') identities.push(data.strategyArtifact)

    const artifacts = new Map<string, PortableResolvedArtifact>()
    const declaredRefs = new Map(data.evidenceRefs.map((ref) => [ref.id, ref]))
    for (const identity of identities) {
      const loaded = await this.loadArtifact(tx, tenantId, identity)
      artifacts.set(identity.artifactId, loaded.artifact)
      for (const ref of loaded.evidenceRefs) {
        const existing = declaredRefs.get(ref.id)
        if (existing && !isDeepStrictEqual(existing, ref)) fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'input evidence differs from producer artifact evidence')
        declaredRefs.set(ref.id, ref)
      }
    }

    const evidence = new Map<string, AgentEvidenceRef>()
    for (const ref of declaredRefs.values()) {
      const stored = await this.market.readEvidence(tx, tenantId, ref.id)
      if (!isDeepStrictEqual(stored.evidence, ref)) fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'declared evidence differs from independent persisted evidence')
      evidence.set(ref.id, ref)
    }
    return new GuanlanPostgresReadPorts(artifacts, evidence)
  }

  private async loadArtifact(tx: Tx, tenantId: string, identity: PortableArtifactIdentity): Promise<{
    artifact: PortableResolvedArtifact
    producer: GuanlanDeclaredProducer
    evidenceRefs: AgentEvidenceRef[]
  }> {
    const producer = await this.producers.resolveProducer(identity)
    if (!producer) fail('POSTGRES_GUANLAN_PRODUCER_NOT_FOUND', 'no exact producer identity was declared for the requested artifact')
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM app_private.agent_artifact_read_fence(${producer.artifactRowId}::uuid, ${tenantId}::uuid)
    `
    if (locked.length !== 1) fail('POSTGRES_GUANLAN_PRODUCER_NOT_FOUND', 'exact producer artifact row is absent for this tenant')
    const row = await tx.agentArtifact.findFirst({
      where: { id: producer.artifactRowId, tenantId },
      include: {
        evidence: { orderBy: { evidenceId: 'asc' } },
        agentRun: { select: { id: true, agentId: true, status: true } },
        agentSkillRun: { select: { id: true, agentRunId: true, skillId: true, status: true } },
      },
    })
    if (!row || !row.agentSkillRun
      || row.agentRunId !== producer.agentRunId
      || row.agentSkillRunId !== producer.agentSkillRunId
      || row.contentFingerprint !== producer.contentFingerprint
      || row.artifactKey !== identity.artifactId
      || row.artifactType !== identity.artifactType
      || row.schemaVersion !== identity.schemaVersion
      || row.artifactVersion !== identity.version
      || row.nativeFingerprint !== identity.fingerprint
      || row.contentFingerprint !== identity.contentFingerprint
      || row.status !== 'final'
      || row.agentRun.id !== producer.agentRunId
      || row.agentSkillRun.id !== producer.agentSkillRunId
      || row.agentSkillRun.agentRunId !== producer.agentRunId
      || row.agentRun.status !== 'completed'
      || row.agentSkillRun.status !== 'completed') {
      fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'persisted producer row does not match the complete declared identity')
    }
    const expectedAgent = identity.artifactType === 'product_qualification_profile_ref' ? 'xiwei' : 'guanlan'
    const expectedSkill = identity.artifactType === 'market_brief'
      ? 'guanlan/research-target-market'
      : identity.artifactType === 'buyer_search_strategy'
        ? 'guanlan/design-buyer-search'
        : undefined
    const profileSkillValid = identity.artifactType !== 'product_qualification_profile_ref'
      || row.agentSkillRun.skillId === 'xiwei/build-product-profile'
      || row.agentSkillRun.skillId === 'xiwei/refresh-product-profile'
    if (row.agentRun.agentId !== expectedAgent || !profileSkillValid || (expectedSkill && row.agentSkillRun.skillId !== expectedSkill)) {
      fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'artifact producer Agent or Skill is not authoritative for this artifact type')
    }
    if (computeAgentCanonicalFingerprint(row.canonicalJson) !== identity.contentFingerprint) {
      fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'persisted artifact canonical bytes do not match the declared content fingerprint')
    }
    if (identity.artifactType === 'product_qualification_profile_ref') {
      const payload = row.canonicalJson as {
        profileVersionId?: unknown
        profileVersion?: unknown
        profileFingerprint?: unknown
        productId?: unknown
        tenantId?: unknown
      }
      if (typeof payload.profileVersionId !== 'string'
        || typeof identity.entityId !== 'string'
        || payload.tenantId !== tenantId
        || payload.productId !== identity.entityId
        || payload.profileVersion !== identity.version
        || payload.profileFingerprint !== identity.fingerprint) {
        fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'profile artifact payload lacks exact canonical profile identity')
      }
      const profile = await tx.productQualificationProfileVersion.findFirst({ where: {
        id: payload.profileVersionId,
        tenantId,
        productId: identity.entityId,
        profileVersion: identity.version,
        profileFingerprint: identity.fingerprint,
      } })
      if (!profile) fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'profile artifact is not bound to the exact persisted profile version row')
    }
    if (identity.artifactType === 'market_brief' || identity.artifactType === 'buyer_search_strategy') {
      if (!producer.domainRowId) fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'canonical market artifact producer lacks exact domain row identity')
      await this.assertDomainArtifactIdentity(tx, tenantId, identity, producer, row.canonicalJson, row.evidence.map((entry) => entry.evidenceId))
    }
    return {
      artifact: {
        identity: structuredClone(identity),
        canonicalJson: row.canonicalJson as Record<string, unknown>,
        evidenceIds: row.evidence.map((entry) => entry.evidenceId),
      },
      producer,
      evidenceRefs: row.evidence.map(agentArtifactEvidenceRowToRef),
    }
  }

  private async assertDomainArtifactIdentity(
    tx: Tx,
    tenantId: string,
    identity: PortableArtifactIdentity,
    producer: GuanlanDeclaredProducer,
    canonicalJson: unknown,
    artifactEvidenceIds: readonly string[],
  ): Promise<void> {
    const row = identity.artifactType === 'market_brief'
      ? await tx.guanlanMarketBriefVersion.findFirst({ where: { id: producer.domainRowId!, tenantId } })
      : await tx.guanlanBuyerSearchStrategyVersion.findFirst({ where: { id: producer.domainRowId!, tenantId } })
    if (!row
      || row.agentRunId !== producer.agentRunId
      || row.agentSkillRunId !== producer.agentSkillRunId
      || row.productId !== identity.entityId
      || row.schemaVersion !== identity.schemaVersion
      || row.nativeFingerprint !== identity.fingerprint
      || row.contentFingerprint !== identity.contentFingerprint
      || (identity.artifactType === 'market_brief'
        ? (row as { briefVersion?: string }).briefVersion
        : (row as { strategyVersion?: string }).strategyVersion) !== identity.version
      || !isDeepStrictEqual(row.canonicalJson, canonicalJson)) {
      fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'domain row and secondary AgentArtifact identity are not byte-identical')
    }
    const lineage = row.evidenceLineage as unknown
    if (!Array.isArray(lineage) || lineage.length !== artifactEvidenceIds.length) {
      fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'domain evidence lineage does not equal the secondary artifact evidence closure')
    }
    const lineageIds = new Set<string>()
    for (const candidate of lineage) {
      const entry = candidate as Partial<GuanlanEvidenceLineageEntry>
      if (typeof entry.evidenceRowId !== 'string' || typeof entry.evidenceId !== 'string' || typeof entry.evidenceFingerprint !== 'string') {
        fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'domain evidence lineage entry is incomplete')
      }
      const stored = await this.market.readEvidence(tx, tenantId, entry.evidenceId)
      if (stored.id !== entry.evidenceRowId || stored.evidenceFingerprint !== entry.evidenceFingerprint || lineageIds.has(entry.evidenceId)) {
        fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'domain evidence lineage row identity or fingerprint changed')
      }
      lineageIds.add(entry.evidenceId)
    }
    if (artifactEvidenceIds.some((id) => !lineageIds.has(id))) {
      fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'domain and secondary artifact evidence ids differ')
    }
  }

  private validatePrepared(tenantId: string, input: AgentSkillInput, prepared: PreparedAgentExecution): void {
    try {
      guanlanSkillResultSchema.parse(prepared.result)
    } catch {
      fail('POSTGRES_GUANLAN_PREPARED_INVALID', 'prepared result violates the Guanlan Skill result contract')
    }
    const operation = (input.data as { operation?: unknown }).operation
    if (operation !== 'research-target-market' && operation !== 'design-buyer-search' && operation !== 'monitor-market-signals') {
      fail('POSTGRES_GUANLAN_PREPARED_INVALID', 'prepared execution has no supported persisted operation')
    }
    const expectedSkill = SKILL_BY_OPERATION[operation]
    if (prepared.tenantId !== tenantId || prepared.result.skillId !== expectedSkill) {
      fail('POSTGRES_GUANLAN_PREPARED_INVALID', 'prepared execution tenant or requested Skill identity drifted')
    }
    const expectedDomain = prepared.result.status === 'completed' && operation === 'research-target-market'
      ? 'market-brief'
      : prepared.result.status === 'completed' && operation === 'design-buyer-search'
        ? 'buyer-search-strategy'
        : undefined
    if (expectedDomain === undefined ? prepared.domainMutations.length !== 0 : prepared.domainMutations.length !== 1 || prepared.domainMutations[0]?.domainType !== expectedDomain) {
      fail('POSTGRES_GUANLAN_PREPARED_INVALID', 'prepared domain mutation does not match the Skill terminal state')
    }
  }

  private async commitDomain(tx: Tx, tenantId: string, input: AgentSkillInput, prepared: PreparedAgentExecution): Promise<{ rowId: string; replayed: boolean }> {
    const data = guanlanPortableDataSchema.parse(input.data)
    const mutation = prepared.domainMutations[0]
    if (!mutation) fail('POSTGRES_GUANLAN_PREPARED_INVALID', 'domain commit was called without a mutation')
    const profile = await this.loadArtifact(tx, tenantId, data.profileArtifact)
    const profileVersionId = (profile.artifact.canonicalJson as { profileVersionId?: unknown }).profileVersionId
    if (typeof profileVersionId !== 'string') fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'profile artifact lacks exact PostgreSQL profile row identity')
    const evidenceLineage = await this.lineage(tx, tenantId, mutation.evidenceIds)
    if (data.operation === 'research-target-market') {
      const saved = await this.market.appendMarketBrief(tx, {
        tenantId,
        productId: data.productId,
        profileVersionId,
        agentRunId: input.context.agentRunId,
        agentSkillRunId: input.context.skillRunId,
        briefVersion: mutation.version,
        schemaVersion: mutation.schemaVersion,
        nativeFingerprint: mutation.fingerprint,
        contentFingerprint: computeAgentCanonicalFingerprint(mutation.canonicalJson),
        canonicalJson: mutation.canonicalJson,
        evidenceLineage,
      })
      return { rowId: saved.row.id, replayed: saved.replayed }
    }
    if (data.operation === 'design-buyer-search') {
      const briefProducer = await this.producers.resolveProducer(data.marketBriefArtifact)
      if (!briefProducer?.domainRowId) fail('POSTGRES_GUANLAN_BINDING_MISMATCH', 'strategy commit lacks exact Brief domain row identity')
      const saved = await this.market.appendBuyerSearchStrategy(tx, {
        tenantId,
        productId: data.productId,
        profileVersionId,
        marketBriefVersionId: briefProducer.domainRowId,
        agentRunId: input.context.agentRunId,
        agentSkillRunId: input.context.skillRunId,
        strategyVersion: mutation.version,
        schemaVersion: mutation.schemaVersion,
        nativeFingerprint: mutation.fingerprint,
        contentFingerprint: computeAgentCanonicalFingerprint(mutation.canonicalJson),
        canonicalJson: mutation.canonicalJson,
        evidenceLineage,
      })
      return { rowId: saved.row.id, replayed: saved.replayed }
    }
    return fail('POSTGRES_GUANLAN_PREPARED_INVALID', 'monitoring may not commit canonical market domain state')
  }

  private async lineage(tx: Tx, tenantId: string, evidenceIds: readonly string[]): Promise<GuanlanEvidenceLineageEntry[]> {
    const entries: GuanlanEvidenceLineageEntry[] = []
    for (const evidenceId of evidenceIds) {
      const stored = await this.market.readEvidence(tx, tenantId, evidenceId)
      entries.push({ evidenceRowId: stored.id, evidenceId, evidenceFingerprint: stored.evidenceFingerprint })
    }
    return entries
  }
}

export type { PortableClaimedRunExecution as GuanlanClaimedRunExecution, GuanlanPortableData }
