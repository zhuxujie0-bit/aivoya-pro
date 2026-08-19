import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { resolve, sep } from 'node:path'

import {
  AGENT_SNAPSHOT_LIMIT_BYTES,
  agentEvidenceRefSchema,
  agentJsonObjectSchema,
  agentSkillInputSchema,
  computeAgentCanonicalFingerprint,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
  type AgentEvidenceRef,
  type AgentSkillInput,
} from '@aivoya/contracts'
import { z } from 'zod'

import {
  PORTABLE_SOURCE_LIMIT_BYTES,
  agentPortableCaseSchema,
  computePortableCaseInputFingerprint,
  type AgentPortableCase,
  type PortableArtifactIdentity,
  type PortableReadPorts,
  type PortableResolvedArtifact,
} from './contracts.js'
import { parsePortableJson, PortableStrictJsonError } from './strict-json.js'

const textDecoder = new TextDecoder('utf-8', { fatal: true })

const storedArtifactSchema = z.object({
  artifactId: z.string(),
  artifactType: z.string(),
  schemaVersion: z.string(),
  version: z.string(),
  fingerprint: z.string(),
  contentFingerprint: z.string(),
  tenantId: z.string(),
  entityId: z.string(),
  canonicalJson: agentJsonObjectSchema,
  evidenceIds: z.array(z.string().trim().min(1).max(256)).max(100),
}).strict().superRefine((artifact, ctx) => {
  const seen = new Set<string>()
  artifact.evidenceIds.forEach((id, index) => {
    if (seen.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceIds', index], message: 'duplicate artifact evidence id' })
    }
    seen.add(id)
  })
})

const storedProviderFixtureSchema = z.object({
  adapterId: z.string(),
  fingerprint: z.string(),
  canonicalJson: agentJsonObjectSchema,
}).strict()

export class PortableCaseReadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortableCaseReadError'
  }
}

export type PortableCaseArtifact = PortableResolvedArtifact

export interface PortableCaseSource {
  readonly id: string
  readonly mediaType: string
  readonly sha256: string
  readonly sizeBytes: number
}

export interface PortableCaseProviderFixture {
  readonly id: string
  readonly adapterId: string
  readonly fingerprint: string
  readonly canonicalJson: Record<string, unknown>
}

export interface PortableCaseSnapshot {
  readonly manifest: AgentPortableCase
  readonly input: AgentSkillInput
  readonly inputFingerprint: string
  readonly inputContentFingerprint: string
  readonly artifacts: readonly PortableCaseArtifact[]
  readonly evidence: readonly AgentEvidenceRef[]
  readonly sources: readonly PortableCaseSource[]
  readonly providerFixtures: readonly PortableCaseProviderFixture[]
  readonly ports: PortableReadPorts
}

function cloneJson<T>(value: T): T {
  return structuredClone(value)
}

function sameIdentity(left: PortableArtifactIdentity, right: PortableArtifactIdentity): boolean {
  return left.artifactId === right.artifactId
    && left.artifactType === right.artifactType
    && left.schemaVersion === right.schemaVersion
    && left.version === right.version
    && left.fingerprint === right.fingerprint
    && left.contentFingerprint === right.contentFingerprint
    && left.tenantId === right.tenantId
    && left.entityId === right.entityId
}

async function resolveContainedFile(root: string, relativePath: string): Promise<string> {
  const declared = resolve(root, relativePath)
  let resolved: string
  try {
    resolved = await realpath(declared)
  } catch {
    throw new PortableCaseReadError(`missing declared file: ${relativePath}`)
  }
  if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) {
    throw new PortableCaseReadError(`declared file escapes the case root: ${relativePath}`)
  }
  const metadata = await stat(resolved)
  if (!metadata.isFile()) {
    throw new PortableCaseReadError(`declared path is not a file: ${relativePath}`)
  }
  return resolved
}

async function readBoundedBytes(root: string, relativePath: string, limit: number): Promise<Uint8Array> {
  const path = await resolveContainedFile(root, relativePath)
  const metadata = await stat(path)
  if (metadata.size > limit) {
    throw new PortableCaseReadError(`declared file exceeds size limit: ${relativePath}`)
  }
  return new Uint8Array(await readFile(path))
}

interface JsonBudget {
  remainingBytes: number
}

async function readBoundedJson(root: string, relativePath: string, budget: JsonBudget): Promise<unknown> {
  const path = await resolveContainedFile(root, relativePath)
  const metadata = await stat(path)
  if (metadata.size > AGENT_SNAPSHOT_LIMIT_BYTES) {
    throw new PortableCaseReadError(`declared JSON exceeds the 1 MiB file limit: ${relativePath}`)
  }
  if (metadata.size > budget.remainingBytes) {
    throw new PortableCaseReadError('portable JSON files exceed the aggregate 1 MiB budget')
  }
  const bytes = new Uint8Array(await readFile(path))
  budget.remainingBytes -= bytes.byteLength
  let text: string
  try {
    text = textDecoder.decode(bytes)
  } catch {
    throw new PortableCaseReadError(`declared JSON is not valid UTF-8: ${relativePath}`)
  }
  try {
    return parsePortableJson(text)
  } catch (error) {
    if (error instanceof PortableStrictJsonError) {
      throw new PortableCaseReadError(`declared JSON cannot be parsed (${error.message}): ${relativePath}`)
    }
    throw new PortableCaseReadError(`declared JSON cannot be parsed: ${relativePath}`)
  }
}

function createReadPorts(
  artifacts: readonly PortableCaseArtifact[],
  evidence: readonly AgentEvidenceRef[],
  sources: readonly PortableCaseSource[],
  fixtures: readonly PortableCaseProviderFixture[],
  sourceRoot: string,
  sourceEntries: AgentPortableCase['sources'],
): PortableReadPorts {
  const artifactsById = new Map(artifacts.map((entry) => [entry.identity.artifactId, entry]))
  const evidenceById = new Map(evidence.map((entry) => [entry.id, entry]))
  const sourcesById = new Map(sources.map((entry) => [entry.id, entry]))
  const sourceEntriesById = new Map(sourceEntries.map((entry) => [entry.id, entry]))
  const fixturesById = new Map(fixtures.map((entry) => [entry.id, entry]))
  return {
    async readArtifact(identity) {
      const stored = artifactsById.get(identity.artifactId)
      if (!stored || !sameIdentity(stored.identity, identity)) {
        throw new PortableCaseReadError(`artifact identity is not declared: ${identity.artifactId}`)
      }
      return cloneJson(stored)
    },
    async readEvidence(evidenceId) {
      const stored = evidenceById.get(evidenceId)
      if (!stored) throw new PortableCaseReadError(`evidence is not declared: ${evidenceId}`)
      return cloneJson(stored)
    },
    async readSource(sourceId) {
      const stored = sourcesById.get(sourceId)
      const entry = sourceEntriesById.get(sourceId)
      if (!stored || !entry) throw new PortableCaseReadError(`source is not declared: ${sourceId}`)
      const bytes = await readBoundedBytes(sourceRoot, entry.path, PORTABLE_SOURCE_LIMIT_BYTES)
      if (bytes.byteLength !== stored.sizeBytes) {
        throw new PortableCaseReadError(`source size changed after case validation: ${sourceId}`)
      }
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (digest !== stored.sha256) {
        throw new PortableCaseReadError(`source digest changed after case validation: ${sourceId}`)
      }
      return bytes
    },
    async readProviderFixture(fixtureId) {
      const stored = fixturesById.get(fixtureId)
      if (!stored) throw new PortableCaseReadError(`provider fixture is not declared: ${fixtureId}`)
      return cloneJson(stored.canonicalJson)
    },
  }
}

export class FileCaseReader {
  static async open(caseRoot: string): Promise<PortableCaseSnapshot> {
    const root = await realpath(caseRoot)
    const jsonBudget = { remainingBytes: AGENT_SNAPSHOT_LIMIT_BYTES }
    const manifest = agentPortableCaseSchema.parse(await readBoundedJson(root, 'case.json', jsonBudget))
    const input = agentSkillInputSchema.parse(await readBoundedJson(root, manifest.input.path, jsonBudget))
    if (!isDeepStrictEqual(input.context, manifest.context)) {
      throw new PortableCaseReadError('input context does not match the portable case manifest')
    }
    const inputContentFingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(input))
    if (inputContentFingerprint !== manifest.input.fingerprint) {
      throw new PortableCaseReadError('input fingerprint does not match the portable case manifest')
    }
    const inputFingerprint = computePortableCaseInputFingerprint(manifest)

    const artifacts: PortableCaseArtifact[] = []
    for (const entry of manifest.artifacts) {
      const stored = storedArtifactSchema.parse(await readBoundedJson(root, entry.path, jsonBudget))
      const identity: PortableArtifactIdentity = {
        artifactId: stored.artifactId,
        artifactType: stored.artifactType,
        schemaVersion: stored.schemaVersion,
        version: stored.version,
        fingerprint: stored.fingerprint,
        contentFingerprint: stored.contentFingerprint,
        tenantId: stored.tenantId,
        entityId: stored.entityId,
      }
      const declared: PortableArtifactIdentity = {
        artifactId: entry.id,
        artifactType: entry.artifactType,
        schemaVersion: entry.schemaVersion,
        version: entry.version,
        fingerprint: entry.fingerprint,
        contentFingerprint: entry.contentFingerprint,
        tenantId: entry.tenantId,
        entityId: entry.entityId,
      }
      if (!sameIdentity(identity, declared)) {
        throw new PortableCaseReadError(`artifact content identity mismatch: ${entry.id}`)
      }
      if (computeAgentCanonicalFingerprint(stored.canonicalJson) !== stored.contentFingerprint) {
        throw new PortableCaseReadError(`artifact content fingerprint mismatch: ${entry.id}`)
      }
      artifacts.push({ identity, canonicalJson: stored.canonicalJson, evidenceIds: stored.evidenceIds })
    }

    const evidence: AgentEvidenceRef[] = []
    for (const entry of manifest.evidence) {
      const stored = agentEvidenceRefSchema.parse(await readBoundedJson(root, entry.path, jsonBudget))
      if (stored.id !== entry.id || stored.tenantId !== entry.tenantId) {
        throw new PortableCaseReadError(`evidence content identity mismatch: ${entry.id}`)
      }
      if (computeAgentCanonicalFingerprint(stored) !== entry.fingerprint) {
        throw new PortableCaseReadError(`evidence content fingerprint mismatch: ${entry.id}`)
      }
      evidence.push(stored)
    }
    const evidenceIds = new Set(evidence.map((ref) => ref.id))
    for (const artifact of artifacts) {
      for (const evidenceId of artifact.evidenceIds) {
        if (!evidenceIds.has(evidenceId)) {
          throw new PortableCaseReadError(
            `artifact evidence closure is incomplete: ${artifact.identity.artifactId}`,
          )
        }
      }
    }

    const sources: PortableCaseSource[] = []
    for (const entry of manifest.sources) {
      const bytes = await readBoundedBytes(root, entry.path, PORTABLE_SOURCE_LIMIT_BYTES)
      if (bytes.byteLength !== entry.sizeBytes) {
        throw new PortableCaseReadError(`source size mismatch: ${entry.id}`)
      }
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (digest !== entry.sha256) {
        throw new PortableCaseReadError(`source digest mismatch: ${entry.id}`)
      }
      sources.push({
        id: entry.id,
        mediaType: entry.mediaType,
        sha256: entry.sha256,
        sizeBytes: entry.sizeBytes,
      })
    }

    const providerFixtures: PortableCaseProviderFixture[] = []
    for (const entry of manifest.providerFixtures) {
      const stored = storedProviderFixtureSchema.parse(await readBoundedJson(root, entry.path, jsonBudget))
      if (stored.adapterId !== entry.adapterId || stored.fingerprint !== entry.fingerprint) {
        throw new PortableCaseReadError(`provider fixture identity mismatch: ${entry.id}`)
      }
      if (computeAgentCanonicalFingerprint(stored.canonicalJson) !== stored.fingerprint) {
        throw new PortableCaseReadError(`provider fixture fingerprint mismatch: ${entry.id}`)
      }
      providerFixtures.push({ id: entry.id, ...stored })
    }

    const sortedArtifacts = artifacts.sort((left, right) => left.identity.artifactId.localeCompare(right.identity.artifactId))
    const sortedEvidence = evidence.sort((left, right) => left.id.localeCompare(right.id))
    const sortedSources = sources.sort((left, right) => left.id.localeCompare(right.id))
    const sortedProviderFixtures = providerFixtures.sort((left, right) => left.id.localeCompare(right.id))
    const ports = createReadPorts(
      sortedArtifacts,
      sortedEvidence,
      sortedSources,
      sortedProviderFixtures,
      root,
      manifest.sources,
    )
    const snapshot = {
      manifest,
      input,
      inputFingerprint,
      inputContentFingerprint,
      artifacts: sortedArtifacts,
      evidence: sortedEvidence,
      sources: sortedSources,
      providerFixtures: sortedProviderFixtures,
      ports,
    }
    return snapshot
  }
}
