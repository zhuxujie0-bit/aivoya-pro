import { isDeepStrictEqual } from 'node:util'

import {
  computeAgentCanonicalFingerprint,
  type AgentEvidenceRef,
  type BuyerSearchStrategy,
  type MarketBrief,
} from '@aivoya/contracts'

import type { Prisma } from '../generated/prisma/client.js'

type Tx = Prisma.TransactionClient

export type GuanlanMarketArtifactStoreErrorCode =
  | 'GUANLAN_MARKET_INVALID'
  | 'GUANLAN_MARKET_CONFLICT'
  | 'GUANLAN_MARKET_NOT_FOUND'
  | 'GUANLAN_MARKET_BINDING_MISMATCH'

export class GuanlanMarketArtifactStoreError extends Error {
  constructor(readonly code: GuanlanMarketArtifactStoreErrorCode, message: string) {
    super(message)
    this.name = 'GuanlanMarketArtifactStoreError'
  }
}

function fail(code: GuanlanMarketArtifactStoreErrorCode, message: string): never {
  throw new GuanlanMarketArtifactStoreError(code, message)
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue
}

/** Exact persisted AgentArtifact coordinates of an evidence producer. */
export interface GuanlanEvidenceProducerTriple {
  readonly artifactRowId: string
  readonly agentRunId: string
  readonly agentSkillRunId: string
}

/** Complete declared identity of the final artifact that produced the evidence. */
export interface GuanlanEvidenceProducerIdentity extends GuanlanEvidenceProducerTriple {
  readonly artifactKey: string
  readonly artifactType: string
  readonly artifactVersion: string
  readonly schemaVersion: string
  readonly nativeFingerprint: string
  readonly contentFingerprint: string
}

export interface GuanlanEvidenceLineageEntry {
  readonly evidenceRowId: string
  readonly evidenceId: string
  readonly evidenceFingerprint: string
}

export interface StoredGuanlanEvidence {
  readonly id: string
  readonly evidenceFingerprint: string
  readonly evidence: AgentEvidenceRef
  readonly sourceIdentity: Readonly<Record<string, unknown>>
  readonly producer?: GuanlanEvidenceProducerTriple
}

export interface GuanlanMarketProducerIdentity extends GuanlanEvidenceProducerTriple {
  readonly contentFingerprint: string
}

/** Rebuilds the immutable AgentEvidenceRef carried by one persisted artifact evidence row. */
export function agentArtifactEvidenceRowToRef(row: {
  tenantId: string
  evidenceId: string
  referenceKind: string
  sourceType: string
  sourceId: string
  claim: string
  capturedAt: Date
  observedAt: Date | null
  expiresAt: Date | null
  confidence: number
  critical: boolean
}): AgentEvidenceRef {
  return {
    id: row.evidenceId,
    tenantId: row.tenantId,
    referenceKind: row.referenceKind as AgentEvidenceRef['referenceKind'],
    sourceType: row.sourceType as AgentEvidenceRef['sourceType'],
    sourceId: row.sourceId,
    claim: row.claim,
    capturedAt: row.capturedAt.toISOString(),
    ...(row.observedAt ? { observedAt: row.observedAt.toISOString() } : {}),
    ...(row.expiresAt ? { expiresAt: row.expiresAt.toISOString() } : {}),
    confidence: row.confidence,
    ...(row.critical ? { critical: true } : {}),
  }
}

interface AppendDomainBase {
  readonly tenantId: string
  readonly productId: string
  readonly profileVersionId: string
  readonly agentRunId: string
  readonly agentSkillRunId: string
  readonly schemaVersion: string
  readonly nativeFingerprint: string
  readonly contentFingerprint: string
  readonly canonicalJson: Readonly<Record<string, unknown>>
  readonly evidenceLineage: readonly GuanlanEvidenceLineageEntry[]
}

export interface AppendMarketBriefInput extends AppendDomainBase {
  readonly briefVersion: string
}

export interface AppendBuyerSearchStrategyInput extends AppendDomainBase {
  readonly strategyVersion: string
  readonly marketBriefVersionId: string
}

export class GuanlanMarketArtifactStore {
  async appendEvidence(tx: Tx, input: {
    evidence: AgentEvidenceRef
    producer?: GuanlanEvidenceProducerIdentity
  }): Promise<StoredGuanlanEvidence> {
    const evidenceFingerprint = computeAgentCanonicalFingerprint(input.evidence)
    const sourceIdentity = {
      referenceKind: input.evidence.referenceKind,
      sourceType: input.evidence.sourceType,
      sourceId: input.evidence.sourceId,
    }
    if (input.producer) await this.assertExactArtifactProducer(tx, input.evidence, input.producer)
    await this.lockLogicalKey(tx, `evidence:${input.evidence.tenantId}:${input.evidence.id}`)
    const existing = await tx.guanlanMarketEvidence.findUnique({
      where: { tenantId_evidenceId: { tenantId: input.evidence.tenantId, evidenceId: input.evidence.id } },
    })
    if (existing) {
      const stored = this.evidenceRow(existing)
      if (stored.evidenceFingerprint !== evidenceFingerprint
        || !isDeepStrictEqual(stored.evidence, input.evidence)
        || !isDeepStrictEqual(stored.sourceIdentity, sourceIdentity)
        || !this.sameProducer(stored.producer, input.producer)) {
        fail('GUANLAN_MARKET_CONFLICT', 'market evidence identity already exists with different canonical bytes or producer lineage')
      }
      return stored
    }
    const row = await tx.guanlanMarketEvidence.create({ data: {
        tenantId: input.evidence.tenantId,
        evidenceId: input.evidence.id,
        evidenceFingerprint,
        canonicalJson: asJson(input.evidence),
        sourceIdentity: asJson(sourceIdentity),
        ...(input.producer ? {
          producerAgentRunId: input.producer.agentRunId,
          producerAgentSkillRunId: input.producer.agentSkillRunId,
          producerArtifactRowId: input.producer.artifactRowId,
        } : {}),
    } })
    return this.evidenceRow(row)
  }

  async readEvidence(tx: Tx, tenantId: string, evidenceId: string): Promise<StoredGuanlanEvidence> {
    const row = await tx.guanlanMarketEvidence.findUnique({ where: { tenantId_evidenceId: { tenantId, evidenceId } } })
    if (!row) fail('GUANLAN_MARKET_NOT_FOUND', 'declared market evidence row was not found')
    const stored = this.evidenceRow(row)
    if (computeAgentCanonicalFingerprint(stored.evidence) !== stored.evidenceFingerprint
      || stored.evidence.tenantId !== tenantId
      || stored.evidence.id !== evidenceId) {
      fail('GUANLAN_MARKET_BINDING_MISMATCH', 'market evidence row failed canonical identity verification')
    }
    return stored
  }

  async appendMarketBrief(tx: Tx, input: AppendMarketBriefInput) {
    this.assertDomainBytes(input, 'market-brief', input.briefVersion)
    await this.lockLogicalKey(tx, `brief:${input.tenantId}:${input.productId}:${input.briefVersion}`)
    const existing = await tx.guanlanMarketBriefVersion.findUnique({ where: {
      tenantId_productId_briefVersion: { tenantId: input.tenantId, productId: input.productId, briefVersion: input.briefVersion },
    } })
    if (existing) {
      if (!this.sameDomainRow(existing, input, 'briefVersion')) fail('GUANLAN_MARKET_CONFLICT', 'market brief version already exists with different canonical bytes or lineage')
      return { row: existing, replayed: true }
    }
    await this.assertOrigin(tx, input, 'guanlan/research-target-market')
    await this.assertProfile(tx, input, input.canonicalJson)
    await this.assertEvidenceLineage(tx, input.tenantId, input.evidenceLineage)
    const row = await tx.guanlanMarketBriefVersion.create({ data: {
        tenantId: input.tenantId,
        productId: input.productId,
        briefVersion: input.briefVersion,
        schemaVersion: input.schemaVersion,
        nativeFingerprint: input.nativeFingerprint,
        contentFingerprint: input.contentFingerprint,
        canonicalJson: asJson(input.canonicalJson),
        evidenceLineage: asJson(input.evidenceLineage),
        profileVersionId: input.profileVersionId,
        agentRunId: input.agentRunId,
        agentSkillRunId: input.agentSkillRunId,
    } })
    return { row, replayed: false }
  }

  async appendBuyerSearchStrategy(tx: Tx, input: AppendBuyerSearchStrategyInput) {
    this.assertDomainBytes(input, 'buyer-search-strategy', input.strategyVersion)
    await this.lockLogicalKey(tx, `strategy:${input.tenantId}:${input.productId}:${input.strategyVersion}`)
    const existing = await tx.guanlanBuyerSearchStrategyVersion.findUnique({ where: {
      tenantId_productId_strategyVersion: { tenantId: input.tenantId, productId: input.productId, strategyVersion: input.strategyVersion },
    } })
    if (existing) {
      if (!this.sameDomainRow(existing, input, 'strategyVersion') || existing.marketBriefVersionId !== input.marketBriefVersionId) {
        fail('GUANLAN_MARKET_CONFLICT', 'buyer search strategy version already exists with different canonical bytes or lineage')
      }
      return { row: existing, replayed: true }
    }
    await this.assertOrigin(tx, input, 'guanlan/design-buyer-search')
    await this.assertProfile(tx, input, input.canonicalJson)
    await this.assertEvidenceLineage(tx, input.tenantId, input.evidenceLineage)
    const brief = await tx.guanlanMarketBriefVersion.findFirst({ where: {
      id: input.marketBriefVersionId,
      tenantId: input.tenantId,
      productId: input.productId,
    } })
    if (!brief
      || brief.briefVersion !== input.canonicalJson.marketBriefVersion
      || brief.nativeFingerprint !== input.canonicalJson.marketBriefFingerprint
      || brief.profileVersionId !== input.profileVersionId) {
      fail('GUANLAN_MARKET_BINDING_MISMATCH', 'strategy is not bound to the exact persisted market brief and profile')
    }
    const row = await tx.guanlanBuyerSearchStrategyVersion.create({ data: {
        tenantId: input.tenantId,
        productId: input.productId,
        strategyVersion: input.strategyVersion,
        schemaVersion: input.schemaVersion,
        nativeFingerprint: input.nativeFingerprint,
        contentFingerprint: input.contentFingerprint,
        canonicalJson: asJson(input.canonicalJson),
        evidenceLineage: asJson(input.evidenceLineage),
        profileVersionId: input.profileVersionId,
        marketBriefVersionId: input.marketBriefVersionId,
        agentRunId: input.agentRunId,
        agentSkillRunId: input.agentSkillRunId,
    } })
    return { row, replayed: false }
  }

  private evidenceRow(row: {
    id: string
    evidenceFingerprint: string
    canonicalJson: unknown
    sourceIdentity: unknown
    producerArtifactRowId: string | null
    producerAgentRunId: string | null
    producerAgentSkillRunId: string | null
  }): StoredGuanlanEvidence {
    return {
      id: row.id,
      evidenceFingerprint: row.evidenceFingerprint,
      evidence: row.canonicalJson as unknown as AgentEvidenceRef,
      sourceIdentity: row.sourceIdentity as Record<string, unknown>,
      ...(row.producerArtifactRowId && row.producerAgentRunId && row.producerAgentSkillRunId ? { producer: {
        artifactRowId: row.producerArtifactRowId,
        agentRunId: row.producerAgentRunId,
        agentSkillRunId: row.producerAgentSkillRunId,
      } } : {}),
    }
  }

  private assertDomainBytes(input: AppendDomainBase, kind: string, version: string): void {
    const nativeContent = { ...input.canonicalJson }
    delete nativeContent.fingerprint
    if (input.canonicalJson.tenantId !== input.tenantId
      || input.canonicalJson.productId !== input.productId
      || input.canonicalJson.version !== version
      || input.canonicalJson.schemaVersion !== input.schemaVersion
      || input.canonicalJson.fingerprint !== input.nativeFingerprint
      || computeAgentCanonicalFingerprint(nativeContent) !== input.nativeFingerprint
      || computeAgentCanonicalFingerprint(input.canonicalJson) !== input.contentFingerprint) {
      fail('GUANLAN_MARKET_INVALID', `${kind} canonical identity or fingerprints are invalid`)
    }
  }

  private async assertOrigin(tx: Tx, input: AppendDomainBase, skillId: string): Promise<void> {
    const skill = await tx.agentSkillRun.findFirst({ where: {
      id: input.agentSkillRunId,
      tenantId: input.tenantId,
      agentRunId: input.agentRunId,
      skillId,
      status: 'running',
      agentRun: { agentId: 'guanlan', status: 'running' },
    } })
    if (!skill) fail('GUANLAN_MARKET_BINDING_MISMATCH', 'domain mutation origin is not the exact running Guanlan Skill')
  }

  private async assertProfile(tx: Tx, input: AppendDomainBase, canonical: Readonly<Record<string, unknown>>): Promise<void> {
    const profile = await tx.productQualificationProfileVersion.findFirst({ where: {
      id: input.profileVersionId,
      tenantId: input.tenantId,
      productId: input.productId,
    } })
    if (!profile
      || profile.profileVersion !== canonical.productProfileVersion
      || profile.profileFingerprint !== canonical.productProfileFingerprint) {
      fail('GUANLAN_MARKET_BINDING_MISMATCH', 'domain mutation is not bound to the exact persisted profile version')
    }
  }

  private async assertEvidenceLineage(tx: Tx, tenantId: string, lineage: readonly GuanlanEvidenceLineageEntry[]): Promise<void> {
    if (new Set(lineage.map((entry) => entry.evidenceId)).size !== lineage.length) {
      fail('GUANLAN_MARKET_INVALID', 'evidence lineage contains duplicate logical evidence ids')
    }
    for (const entry of lineage) {
      const row = await tx.guanlanMarketEvidence.findFirst({ where: {
        id: entry.evidenceRowId,
        tenantId,
        evidenceId: entry.evidenceId,
        evidenceFingerprint: entry.evidenceFingerprint,
      } })
      if (!row) fail('GUANLAN_MARKET_BINDING_MISMATCH', 'domain evidence lineage is missing or changed')
    }
  }

  private sameProducer(stored: GuanlanEvidenceProducerTriple | undefined, input: GuanlanEvidenceProducerIdentity | undefined): boolean {
    if (!stored || !input) return stored === undefined && input === undefined
    return stored.artifactRowId === input.artifactRowId
      && stored.agentRunId === input.agentRunId
      && stored.agentSkillRunId === input.agentSkillRunId
  }

  private async assertExactArtifactProducer(tx: Tx, evidence: AgentEvidenceRef, producer: GuanlanEvidenceProducerIdentity): Promise<void> {
    const artifact = await tx.agentArtifact.findFirst({
      where: {
        id: producer.artifactRowId,
        tenantId: evidence.tenantId,
        agentRunId: producer.agentRunId,
        agentSkillRunId: producer.agentSkillRunId,
      },
      include: {
        evidence: true,
        agentRun: { select: { status: true } },
        agentSkillRun: { select: { status: true } },
      },
    })
    if (!artifact || !artifact.agentSkillRun
      || artifact.status !== 'final'
      || artifact.agentRun.status !== 'completed'
      || artifact.agentSkillRun.status !== 'completed'
      || artifact.artifactKey !== producer.artifactKey
      || artifact.artifactType !== producer.artifactType
      || artifact.artifactVersion !== producer.artifactVersion
      || artifact.schemaVersion !== producer.schemaVersion
      || artifact.nativeFingerprint !== producer.nativeFingerprint
      || artifact.contentFingerprint !== producer.contentFingerprint
      || computeAgentCanonicalFingerprint(artifact.canonicalJson) !== producer.contentFingerprint) {
      fail('GUANLAN_MARKET_BINDING_MISMATCH', 'evidence producer identity does not resolve to one exact final artifact of a completed producer')
    }
    const closure = artifact.evidence.filter((entry) => entry.evidenceId === evidence.id)
    if (closure.length !== 1 || !isDeepStrictEqual(agentArtifactEvidenceRowToRef(closure[0]!), evidence)) {
      fail('GUANLAN_MARKET_BINDING_MISMATCH', 'evidence identity does not belong to the declared producer artifact evidence closure')
    }
  }

  private sameDomainRow(
    row: { schemaVersion: string; nativeFingerprint: string; contentFingerprint: string; canonicalJson: unknown; evidenceLineage: unknown; profileVersionId: string; agentRunId: string; agentSkillRunId: string } & Record<string, unknown>,
    input: AppendDomainBase,
    versionField: 'briefVersion' | 'strategyVersion',
  ): boolean {
    return row[versionField] === input.canonicalJson.version
      && row.schemaVersion === input.schemaVersion
      && row.nativeFingerprint === input.nativeFingerprint
      && row.contentFingerprint === input.contentFingerprint
      && row.profileVersionId === input.profileVersionId
      && row.agentRunId === input.agentRunId
      && row.agentSkillRunId === input.agentSkillRunId
      && isDeepStrictEqual(row.canonicalJson, input.canonicalJson)
      && isDeepStrictEqual(row.evidenceLineage, input.evidenceLineage)
  }

  private async lockLogicalKey(tx: Tx, key: string): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS locked`
  }
}

export type { MarketBrief, BuyerSearchStrategy }
