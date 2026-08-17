import { randomUUID } from 'node:crypto'
import { access, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'

import {
  AGENT_SNAPSHOT_LIMIT_BYTES,
  agentEvidenceRefSchema,
  agentSkillResultSchema,
  agentStableStringify,
  computeAgentCanonicalFingerprint,
} from '@aivoya/contracts'

import {
  PORTABLE_RUN_SCHEMA_VERSION,
  agentPortableCaseSchema,
  agentPortableRunSchema,
  computePortableCaseInputFingerprint,
  preparedAgentArtifactSchema,
  preparedAgentDomainMutationSchema,
  preparedAgentExecutionSchema,
  type AgentPortableCase,
  type AgentPortableRun,
  type PreparedAgentExecution,
} from './contracts.js'
import { parsePortableJson } from './strict-json.js'

const textDecoder = new TextDecoder('utf-8', { fatal: true })
const textEncoder = new TextEncoder()
const PORTABLE_OUTPUT_GRAPH_LIMIT_BYTES = AGENT_SNAPSHOT_LIMIT_BYTES * 2

export class PortableOutputStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortableOutputStoreError'
  }
}

export class PortableOutputConflictError extends PortableOutputStoreError {
  constructor(message: string) {
    super(message)
    this.name = 'PortableOutputConflictError'
  }
}

export interface FileOutputCommitInput {
  readonly outputRoot: string
  readonly portableCase: AgentPortableCase
  readonly prepared: PreparedAgentExecution
}

function sorted<T>(values: readonly T[], identity: (value: T) => string): T[] {
  return [...values].sort((left, right) => {
    const leftIdentity = identity(left)
    const rightIdentity = identity(right)
    return leftIdentity < rightIdentity ? -1 : leftIdentity > rightIdentity ? 1 : 0
  })
}

export function normalizePreparedAgentExecutionForFingerprint(prepared: PreparedAgentExecution) {
  return {
    tenantId: prepared.tenantId,
    result: {
      status: prepared.result.status,
      skillId: prepared.result.skillId,
      data: prepared.result.data,
      evidenceRefs: sorted(prepared.result.evidenceRefs, (ref) => ref.id),
      telemetry: {
        modelVersion: prepared.result.telemetry.modelVersion,
        promptVersion: prepared.result.telemetry.promptVersion,
      },
      nextHandoffs: [...prepared.result.nextHandoffs].sort(),
      ...(prepared.result.error ? { error: prepared.result.error } : {}),
    },
    artifacts: sorted(prepared.artifacts, (artifact) => artifact.artifactId).map((artifact) => ({
      ...artifact,
      evidenceIds: [...artifact.evidenceIds].sort(),
    })),
    domainMutations: sorted(
      prepared.domainMutations,
      (mutation) => `${mutation.domainType}\u0000${mutation.identity}\u0000${mutation.version}`,
    ).map((mutation) => ({ ...mutation, evidenceIds: [...mutation.evidenceIds].sort() })),
    evidenceProjections: sorted(prepared.evidenceProjections, (ref) => ref.id),
  }
}

function outputPath(kind: string, identity: unknown): string {
  return `${kind}/${computeAgentCanonicalFingerprint({ kind, identity })}.json`
}

function buildOutputPaths(prepared: PreparedAgentExecution) {
  return {
    result: 'result.json',
    artifacts: sorted(prepared.artifacts, (artifact) => artifact.artifactId)
      .map((artifact) => outputPath('artifacts', artifact.artifactId)),
    domain: sorted(
      prepared.domainMutations,
      (mutation) => `${mutation.domainType}\u0000${mutation.identity}\u0000${mutation.version}`,
    ).map((mutation) => outputPath('domain', {
      domainType: mutation.domainType,
      identity: mutation.identity,
      version: mutation.version,
    })),
    evidence: sorted(prepared.evidenceProjections, (ref) => ref.id)
      .map((ref) => outputPath('evidence', ref.id)),
  }
}

function sourceLineage(portableCase: AgentPortableCase) {
  return sorted(portableCase.artifacts, (artifact) => artifact.id).map((artifact) => ({
    artifactId: artifact.id,
    artifactType: artifact.artifactType,
    schemaVersion: artifact.schemaVersion,
    version: artifact.version,
    fingerprint: artifact.fingerprint,
    contentFingerprint: artifact.contentFingerprint,
  }))
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function writeJson(root: string, relativePath: string, value: unknown): Promise<void> {
  const path = join(root, relativePath)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${agentStableStringify(value)}\n`, { encoding: 'utf8', flag: 'wx' })
}

interface JsonBudget {
  remainingBytes: number
}

async function readJson(root: string, relativePath: string, budget: JsonBudget): Promise<unknown> {
  try {
    const declared = resolve(root, relativePath)
    const resolved = await realpath(declared)
    if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) {
      throw new Error('outside output root')
    }
    const metadata = await stat(resolved)
    if (!metadata.isFile() || metadata.size > AGENT_SNAPSHOT_LIMIT_BYTES) {
      throw new Error('invalid output file size')
    }
    if (metadata.size > budget.remainingBytes) {
      throw new PortableOutputConflictError('existing output exceeds the aggregate JSON budget')
    }
    budget.remainingBytes -= metadata.size
    const bytes = await readFile(resolved)
    return parsePortableJson(textDecoder.decode(bytes))
  } catch (error) {
    if (error instanceof PortableOutputConflictError) throw error
    throw new PortableOutputConflictError(`existing output is incomplete or invalid: ${relativePath}`)
  }
}

async function readExistingPrepared(
  root: string,
  run: AgentPortableRun,
  budget: JsonBudget,
): Promise<PreparedAgentExecution> {
  const result = agentSkillResultSchema.parse(await readJson(root, run.outputPaths.result, budget))
  const artifacts = []
  for (const path of run.outputPaths.artifacts) {
    const stored = await readJson(root, path, budget)
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
      throw new PortableOutputConflictError(`existing output artifact is invalid: ${path}`)
    }
    const artifact = { ...(stored as Record<string, unknown>) }
    if (artifact.tenantId !== run.tenantId) {
      throw new PortableOutputConflictError(`existing output artifact has a tenant conflict: ${path}`)
    }
    if (artifact.canonicalJson === null || typeof artifact.canonicalJson !== 'object') {
      throw new PortableOutputConflictError(`existing output artifact content is invalid: ${path}`)
    }
    if (artifact.contentFingerprint !== computeAgentCanonicalFingerprint(artifact.canonicalJson)) {
      throw new PortableOutputConflictError(`existing output artifact content has changed: ${path}`)
    }
    delete artifact.tenantId
    delete artifact.contentFingerprint
    artifacts.push(preparedAgentArtifactSchema.parse(artifact))
  }
  const domainMutations = []
  for (const path of run.outputPaths.domain) {
    domainMutations.push(preparedAgentDomainMutationSchema.parse(await readJson(root, path, budget)))
  }
  const evidenceProjections = []
  for (const path of run.outputPaths.evidence) {
    evidenceProjections.push(agentEvidenceRefSchema.parse(await readJson(root, path, budget)))
  }
  return preparedAgentExecutionSchema.parse({
    tenantId: run.tenantId,
    result,
    artifacts,
    domainMutations,
    evidenceProjections,
  })
}

function storedArtifactValue(prepared: PreparedAgentExecution, artifact: PreparedAgentExecution['artifacts'][number]) {
  return {
    tenantId: prepared.tenantId,
    contentFingerprint: computeAgentCanonicalFingerprint(artifact.canonicalJson),
    ...artifact,
  }
}

function serializedJsonBytes(value: unknown): number {
  return textEncoder.encode(`${agentStableStringify(value)}\n`).byteLength
}

function assertOutputGraphWithinBudget(run: AgentPortableRun, prepared: PreparedAgentExecution): void {
  const totalBytes = [
    run,
    prepared.result,
    ...prepared.artifacts.map((artifact) => storedArtifactValue(prepared, artifact)),
    ...prepared.domainMutations,
    ...prepared.evidenceProjections,
  ].reduce((total, value) => total + serializedJsonBytes(value), 0)
  if (totalBytes > PORTABLE_OUTPUT_GRAPH_LIMIT_BYTES) {
    throw new PortableOutputStoreError('prepared output exceeds the aggregate JSON budget')
  }
}

function createRun(
  portableCase: AgentPortableCase,
  prepared: PreparedAgentExecution,
): AgentPortableRun {
  const inputFingerprint = computePortableCaseInputFingerprint(portableCase)
  const semanticOutputFingerprint = computeAgentCanonicalFingerprint(
    normalizePreparedAgentExecutionForFingerprint(prepared),
  )
  return agentPortableRunSchema.parse({
    schemaVersion: PORTABLE_RUN_SCHEMA_VERSION,
    caseId: portableCase.caseId,
    tenantId: portableCase.context.tenantId,
    agentId: portableCase.agentId,
    skillId: portableCase.skillId,
    moduleVersion: portableCase.moduleVersion,
    contractVersion: portableCase.contractVersion,
    outputIdentity: portableCase.output.identity,
    idempotencyFingerprint: portableCase.output.idempotencyFingerprint,
    inputFingerprint,
    semanticOutputFingerprint,
    status: prepared.result.status,
    replayed: false,
    outputPaths: buildOutputPaths(prepared),
    sourceLineage: sourceLineage(portableCase),
  })
}

function sameRunIdentity(left: AgentPortableRun, right: AgentPortableRun): boolean {
  return left.schemaVersion === right.schemaVersion
    && left.caseId === right.caseId
    && left.tenantId === right.tenantId
    && left.agentId === right.agentId
    && left.skillId === right.skillId
    && left.moduleVersion === right.moduleVersion
    && left.contractVersion === right.contractVersion
    && left.outputIdentity === right.outputIdentity
    && left.idempotencyFingerprint === right.idempotencyFingerprint
    && left.inputFingerprint === right.inputFingerprint
    && left.semanticOutputFingerprint === right.semanticOutputFingerprint
    && left.status === right.status
    && agentStableStringify(left.outputPaths) === agentStableStringify(right.outputPaths)
    && agentStableStringify(left.sourceLineage) === agentStableStringify(right.sourceLineage)
}

async function resolveReplay(outputRoot: string, desired: AgentPortableRun): Promise<AgentPortableRun> {
  const metadata = await lstat(outputRoot)
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new PortableOutputConflictError('existing output target is not an owned portable directory')
  }
  const root = await realpath(outputRoot)
  const budget = { remainingBytes: PORTABLE_OUTPUT_GRAPH_LIMIT_BYTES }
  const existing = agentPortableRunSchema.parse(await readJson(root, 'run.json', budget))
  if (!sameRunIdentity(existing, desired)) {
    throw new PortableOutputConflictError('existing portable output conflicts with the requested run')
  }
  let storedPrepared: PreparedAgentExecution
  try {
    storedPrepared = await readExistingPrepared(root, existing, budget)
  } catch (error) {
    if (error instanceof PortableOutputConflictError) throw error
    throw new PortableOutputConflictError('existing portable output does not match its run record')
  }
  const storedSemantic = computeAgentCanonicalFingerprint(
    normalizePreparedAgentExecutionForFingerprint(storedPrepared),
  )
  if (storedSemantic !== existing.semanticOutputFingerprint) {
    throw new PortableOutputConflictError('existing portable output was changed after commit')
  }
  return { ...existing, replayed: true }
}

export class FileOutputStore {
  static async commit(input: FileOutputCommitInput): Promise<AgentPortableRun> {
    const portableCase = agentPortableCaseSchema.parse(input.portableCase)
    const prepared = preparedAgentExecutionSchema.parse(input.prepared)
    if (prepared.tenantId !== portableCase.context.tenantId) {
      throw new PortableOutputStoreError('prepared tenant scope does not match the portable case')
    }
    if (prepared.result.skillId !== portableCase.skillId) {
      throw new PortableOutputStoreError('prepared Skill scope does not match the portable case')
    }
    const desiredRun = createRun(portableCase, prepared)
    assertOutputGraphWithinBudget(desiredRun, prepared)
    if (await pathExists(input.outputRoot)) {
      return resolveReplay(input.outputRoot, desiredRun)
    }

    const parent = dirname(input.outputRoot)
    try {
      await mkdir(parent, { recursive: true })
    } catch {
      throw new PortableOutputStoreError('portable output parent is unavailable')
    }
    const temporaryRoot = join(parent, `.${basename(input.outputRoot)}.tmp-${randomUUID()}`)
    let committed = false
    try {
      await mkdir(temporaryRoot, { recursive: false })
      await writeJson(temporaryRoot, desiredRun.outputPaths.result, prepared.result)
      const artifacts = sorted(prepared.artifacts, (artifact) => artifact.artifactId)
      for (const [index, artifact] of artifacts.entries()) {
        await writeJson(
          temporaryRoot,
          desiredRun.outputPaths.artifacts[index]!,
          storedArtifactValue(prepared, artifact),
        )
      }
      const mutations = sorted(
        prepared.domainMutations,
        (mutation) => `${mutation.domainType}\u0000${mutation.identity}\u0000${mutation.version}`,
      )
      for (const [index, mutation] of mutations.entries()) {
        await writeJson(temporaryRoot, desiredRun.outputPaths.domain[index]!, mutation)
      }
      const evidence = sorted(prepared.evidenceProjections, (ref) => ref.id)
      for (const [index, ref] of evidence.entries()) {
        await writeJson(temporaryRoot, desiredRun.outputPaths.evidence[index]!, ref)
      }
      await writeJson(temporaryRoot, 'run.json', desiredRun)
      await rename(temporaryRoot, input.outputRoot)
      committed = true
      return desiredRun
    } catch (error) {
      if (await pathExists(input.outputRoot)) {
        return resolveReplay(input.outputRoot, desiredRun)
      }
      if (error instanceof PortableOutputStoreError) throw error
      throw new PortableOutputStoreError('portable output commit failed')
    } finally {
      if (!committed) await rm(temporaryRoot, { recursive: true, force: true })
    }
  }
}
