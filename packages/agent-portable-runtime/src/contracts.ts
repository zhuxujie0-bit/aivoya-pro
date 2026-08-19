import { isDeepStrictEqual } from 'node:util'

import { z } from 'zod'

import {
  AGENT_SNAPSHOT_LIMIT_BYTES,
  agentEvidenceRefSchema,
  agentIdSchema,
  agentJsonObjectSchema,
  agentOpaqueVersionSchema,
  agentRunContextSchema,
  agentSerializedSizeWithin,
  agentSha256Schema,
  agentSkillIdSchema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
  skillResultStatusSchema,
  type AgentEvidenceRef,
  type AgentId,
  type AgentRunContext,
  type AgentSkillId,
  type AgentSkillInput,
  type AgentSkillResult,
} from '@aivoya/contracts'

export const PORTABLE_CASE_SCHEMA_VERSION = 'agent-portable-case/1' as const
export const PORTABLE_RUN_SCHEMA_VERSION = 'agent-portable-run/1' as const
export const PORTABLE_SOURCE_LIMIT_BYTES = 100_000_000

const portableIdentifierSchema = z.string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[a-z0-9][a-z0-9._:-]*$/i)

const portableVersionIdentifierSchema = z.string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i)

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint <= 31 || codePoint === 127
  })
}

const portableDomainIdentitySchema = z.string()
  .trim()
  .min(1)
  .max(512)
  .refine((value) => !containsControlCharacter(value), {
    message: 'domain identity must not contain control characters',
  })

export const portableRelativePathSchema = z.string()
  .min(1)
  .max(1_024)
  .refine((value) => !value.includes('\\'), { message: 'path must use POSIX separators' })
  .refine((value) => !value.startsWith('/') && !/^[a-z]:\//i.test(value), {
    message: 'path must be relative',
  })
  .refine((value) => !containsControlCharacter(value), {
    message: 'path must not contain control characters',
  })
  .refine((value) => {
    const segments = value.split('/')
    return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
  }, { message: 'path must be normalized and traversal-free' })

const portableInputPointerSchema = z.object({
  path: portableRelativePathSchema,
  fingerprint: agentSha256Schema,
}).strict()

const portableArtifactIndexEntrySchema = z.object({
  id: portableIdentifierSchema,
  artifactType: portableVersionIdentifierSchema,
  schemaVersion: portableVersionIdentifierSchema,
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: portableIdentifierSchema,
  path: portableRelativePathSchema,
}).strict()

const portableEvidenceIndexEntrySchema = z.object({
  id: portableIdentifierSchema,
  tenantId: z.string().uuid(),
  fingerprint: agentSha256Schema,
  path: portableRelativePathSchema,
}).strict()

const portableSourceIndexEntrySchema = z.object({
  id: portableIdentifierSchema,
  path: portableRelativePathSchema,
  mediaType: z.string().trim().min(1).max(128).regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i),
  sha256: agentSha256Schema,
  sizeBytes: z.number().int().min(0).max(PORTABLE_SOURCE_LIMIT_BYTES),
}).strict()

const portableProviderFixtureIndexEntrySchema = z.object({
  id: portableIdentifierSchema,
  adapterId: portableVersionIdentifierSchema,
  path: portableRelativePathSchema,
  fingerprint: agentSha256Schema,
}).strict()

const portableOutputIdentitySchema = z.object({
  identity: portableIdentifierSchema,
  idempotencyFingerprint: agentSha256Schema,
}).strict()

function skillBelongsToAgent(agentId: AgentId, skillId: AgentSkillId): boolean {
  return skillId.startsWith(`${agentId}/`)
}

function addDuplicateIssues(
  values: readonly string[],
  path: string,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>()
  values.forEach((value, index) => {
    if (seen.has(value)) {
      ctx.addIssue({ code: 'custom', path: [path, index], message: `duplicate ${path} identity` })
    }
    seen.add(value)
  })
}

function addPathCollisionIssues(
  paths: readonly { path: string; location: (string | number)[] }[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Map<string, (string | number)[]>()
  for (const entry of paths) {
    const key = entry.path.normalize('NFC').toLocaleLowerCase('en-US')
    const previous = seen.get(key)
    if (previous) {
      ctx.addIssue({
        code: 'custom',
        path: entry.location,
        message: `case-insensitive path collision with ${previous.join('.')}`,
      })
    } else {
      seen.set(key, entry.location)
    }
  }
}

function addSafeEnvelopeIssues(value: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const safe = agentJsonObjectSchema.safeParse(value)
  if (!safe.success) {
    ctx.addIssue({ code: 'custom', path: [], message: 'portable envelope must be safe provider-neutral JSON' })
  }
  if (!agentSerializedSizeWithin(value, AGENT_SNAPSHOT_LIMIT_BYTES)) {
    ctx.addIssue({ code: 'custom', path: [], message: 'portable envelope exceeds the 1 MiB UTF-8 limit' })
  }
}

export const agentPortableCaseSchema = z.object({
  schemaVersion: z.literal(PORTABLE_CASE_SCHEMA_VERSION),
  caseId: portableIdentifierSchema,
  agentId: agentIdSchema,
  skillId: agentSkillIdSchema,
  moduleVersion: portableVersionIdentifierSchema,
  contractVersion: portableVersionIdentifierSchema,
  context: agentRunContextSchema,
  input: portableInputPointerSchema,
  artifacts: z.array(portableArtifactIndexEntrySchema).max(100),
  evidence: z.array(portableEvidenceIndexEntrySchema).max(100),
  sources: z.array(portableSourceIndexEntrySchema).max(100),
  providerFixtures: z.array(portableProviderFixtureIndexEntrySchema).max(100),
  output: portableOutputIdentitySchema,
}).strict().superRefine((portableCase, ctx) => {
  if (!skillBelongsToAgent(portableCase.agentId, portableCase.skillId)) {
    ctx.addIssue({ code: 'custom', path: ['skillId'], message: 'skill does not belong to Agent' })
  }
  if (portableCase.context.agentId !== portableCase.agentId) {
    ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'context Agent mismatch' })
  }

  const logicalIds = [
    ...portableCase.artifacts.map((entry) => entry.id),
    ...portableCase.evidence.map((entry) => entry.id),
    ...portableCase.sources.map((entry) => entry.id),
    ...portableCase.providerFixtures.map((entry) => entry.id),
  ]
  addDuplicateIssues(logicalIds, 'logicalIds', ctx)

  portableCase.artifacts.forEach((entry, index) => {
    if (entry.tenantId !== portableCase.context.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['artifacts', index, 'tenantId'], message: 'cross-tenant artifact' })
    }
  })
  portableCase.evidence.forEach((entry, index) => {
    if (entry.tenantId !== portableCase.context.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['evidence', index, 'tenantId'], message: 'cross-tenant evidence' })
    }
  })

  addPathCollisionIssues([
    { path: portableCase.input.path, location: ['input', 'path'] },
    ...portableCase.artifacts.map((entry, index) => ({ path: entry.path, location: ['artifacts', index, 'path'] })),
    ...portableCase.evidence.map((entry, index) => ({ path: entry.path, location: ['evidence', index, 'path'] })),
    ...portableCase.sources.map((entry, index) => ({ path: entry.path, location: ['sources', index, 'path'] })),
    ...portableCase.providerFixtures.map((entry, index) => ({
      path: entry.path,
      location: ['providerFixtures', index, 'path'],
    })),
  ], ctx)
  addSafeEnvelopeIssues(portableCase, ctx)
})

export type AgentPortableCase = z.infer<typeof agentPortableCaseSchema>

export function computePortableCaseInputFingerprint(value: AgentPortableCase): string {
  const portableCase = agentPortableCaseSchema.parse(value)
  const byId = <T extends { id: string }>(entries: readonly T[]) =>
    [...entries].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  const withoutPath = <T extends { path: string }>(entry: T) => {
    const identity: Record<string, unknown> = { ...entry }
    delete identity.path
    return identity
  }
  return computeAgentCanonicalFingerprint({
    agentId: portableCase.agentId,
    skillId: portableCase.skillId,
    moduleVersion: portableCase.moduleVersion,
    contractVersion: portableCase.contractVersion,
    inputFingerprint: portableCase.input.fingerprint,
    artifacts: byId(portableCase.artifacts).map(withoutPath),
    evidence: byId(portableCase.evidence).map(withoutPath),
    sources: byId(portableCase.sources).map(withoutPath),
    providerFixtures: byId(portableCase.providerFixtures).map(withoutPath),
  })
}

export const preparedAgentArtifactSchema = z.object({
  artifactId: portableIdentifierSchema,
  entityId: portableIdentifierSchema,
  artifactType: portableVersionIdentifierSchema,
  schemaVersion: portableVersionIdentifierSchema,
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  canonicalJson: agentJsonObjectSchema,
  evidenceIds: z.array(portableIdentifierSchema).max(100),
}).strict()

export const preparedAgentDomainMutationSchema = z.object({
  domainType: portableVersionIdentifierSchema,
  identity: portableDomainIdentitySchema,
  schemaVersion: portableVersionIdentifierSchema,
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  canonicalJson: agentJsonObjectSchema,
  evidenceIds: z.array(portableIdentifierSchema).max(100),
}).strict()

export const preparedAgentExecutionSchema = z.object({
  tenantId: z.string().uuid(),
  result: agentSkillResultSchema,
  artifacts: z.array(preparedAgentArtifactSchema).max(100),
  domainMutations: z.array(preparedAgentDomainMutationSchema).max(100),
  evidenceProjections: z.array(agentEvidenceRefSchema).max(100),
}).strict().superRefine((execution, ctx) => {
  addDuplicateIssues(execution.artifacts.map((artifact) => artifact.artifactId), 'artifacts', ctx)
  addDuplicateIssues(
    execution.domainMutations.map((mutation) => `${mutation.domainType}:${mutation.identity}:${mutation.version}`),
    'domainMutations',
    ctx,
  )
  addDuplicateIssues(execution.evidenceProjections.map((ref) => ref.id), 'evidenceProjections', ctx)
  execution.artifacts.forEach((artifact, index) => {
    addDuplicateIssues(artifact.evidenceIds, `artifacts.${index}.evidenceIds`, ctx)
  })
  execution.domainMutations.forEach((mutation, index) => {
    addDuplicateIssues(mutation.evidenceIds, `domainMutations.${index}.evidenceIds`, ctx)
  })

  if (execution.result.status !== 'completed' && execution.domainMutations.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['domainMutations'], message: 'only completed results may mutate domains' })
  }
  if (
    (execution.result.status === 'stopped' || execution.result.status === 'failed')
    && execution.artifacts.length > 0
  ) {
    ctx.addIssue({ code: 'custom', path: ['artifacts'], message: 'stopped and failed results cannot emit artifacts' })
  }

  const resultEvidenceById = new Map(execution.result.evidenceRefs.map((ref) => [ref.id, ref]))
  const projectionById = new Map(execution.evidenceProjections.map((ref) => [ref.id, ref]))
  for (const [id, projection] of projectionById) {
    const resultRef = resultEvidenceById.get(id)
    if (!resultRef) {
      ctx.addIssue({ code: 'custom', path: ['evidenceProjections'], message: `unreferenced evidence projection ${id}` })
      continue
    }
    if (!isDeepStrictEqual(projection, resultRef)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceProjections'], message: `evidence projection mismatch ${id}` })
    }
  }
  for (const id of resultEvidenceById.keys()) {
    if (!projectionById.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['evidenceProjections'], message: `missing evidence projection ${id}` })
    }
  }

  execution.evidenceProjections.forEach((ref, index) => {
    if (ref.tenantId !== execution.tenantId) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidenceProjections', index, 'tenantId'],
        message: 'evidence projection tenant does not match prepared execution tenant',
      })
    }
  })
  const checkClosure = (ids: readonly string[], path: (string | number)[]) => {
    ids.forEach((id, index) => {
      if (!projectionById.has(id)) {
        ctx.addIssue({ code: 'custom', path: [...path, index], message: `unclosed evidence id ${id}` })
      }
    })
  }
  execution.artifacts.forEach((artifact, index) => {
    checkClosure(artifact.evidenceIds, ['artifacts', index, 'evidenceIds'])
  })
  execution.domainMutations.forEach((mutation, index) => {
    checkClosure(mutation.evidenceIds, ['domainMutations', index, 'evidenceIds'])
  })
  addSafeEnvelopeIssues(execution, ctx)
})

export type PreparedAgentArtifact = z.infer<typeof preparedAgentArtifactSchema>
export type PreparedAgentDomainMutation = z.infer<typeof preparedAgentDomainMutationSchema>
export type PreparedAgentExecution = z.infer<typeof preparedAgentExecutionSchema>

const portableOutputPathsSchema = z.object({
  result: portableRelativePathSchema,
  artifacts: z.array(portableRelativePathSchema).max(100),
  domain: z.array(portableRelativePathSchema).max(100),
  evidence: z.array(portableRelativePathSchema).max(100),
}).strict()

const portableSourceLineageSchema = z.object({
  artifactId: portableIdentifierSchema,
  artifactType: portableVersionIdentifierSchema,
  schemaVersion: portableVersionIdentifierSchema,
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
}).strict()

export const agentPortableRunSchema = z.object({
  schemaVersion: z.literal(PORTABLE_RUN_SCHEMA_VERSION),
  caseId: portableIdentifierSchema,
  tenantId: z.string().uuid(),
  agentId: agentIdSchema,
  skillId: agentSkillIdSchema,
  moduleVersion: portableVersionIdentifierSchema,
  contractVersion: portableVersionIdentifierSchema,
  outputIdentity: portableIdentifierSchema,
  idempotencyFingerprint: agentSha256Schema,
  inputFingerprint: agentSha256Schema,
  semanticOutputFingerprint: agentSha256Schema,
  status: skillResultStatusSchema,
  replayed: z.boolean(),
  outputPaths: portableOutputPathsSchema,
  sourceLineage: z.array(portableSourceLineageSchema).max(100),
}).strict().superRefine((run, ctx) => {
  if (!skillBelongsToAgent(run.agentId, run.skillId)) {
    ctx.addIssue({ code: 'custom', path: ['skillId'], message: 'skill does not belong to Agent' })
  }
  addDuplicateIssues(run.sourceLineage.map((entry) => entry.artifactId), 'sourceLineage', ctx)
  addPathCollisionIssues([
    { path: run.outputPaths.result, location: ['outputPaths', 'result'] },
    ...run.outputPaths.artifacts.map((path, index) => ({ path, location: ['outputPaths', 'artifacts', index] })),
    ...run.outputPaths.domain.map((path, index) => ({ path, location: ['outputPaths', 'domain', index] })),
    ...run.outputPaths.evidence.map((path, index) => ({ path, location: ['outputPaths', 'evidence', index] })),
  ], ctx)
  addSafeEnvelopeIssues(run, ctx)
})

export type AgentPortableRun = z.infer<typeof agentPortableRunSchema>

export type PortableExecutionContext = AgentRunContext

export type PortableArtifactIdentity = {
  artifactId: string
  artifactType: string
  schemaVersion: string
  version: string
  fingerprint: string
  contentFingerprint: string
  tenantId: string
  entityId?: string
}

export interface PortableResolvedArtifact {
  readonly identity: PortableArtifactIdentity
  readonly canonicalJson: Record<string, unknown>
  readonly evidenceIds: readonly string[]
}

export interface PortableReadPorts {
  readArtifact(identity: PortableArtifactIdentity): Promise<PortableResolvedArtifact>
  readEvidence(evidenceId: string): Promise<AgentEvidenceRef>
  readSource(sourceId: string): Promise<Uint8Array>
  readProviderFixture(fixtureId: string): Promise<Record<string, unknown>>
}

export type PortableModuleInvocation = Readonly<{
  agentId: AgentId
  skillId: AgentSkillId
}>

export interface PortableAgentModule {
  readonly agentId: AgentId
  readonly moduleVersion: string
  readonly skillIds: readonly AgentSkillId[]
  prepare(
    context: PortableExecutionContext,
    input: AgentSkillInput,
    ports: PortableReadPorts,
    invocation?: PortableModuleInvocation,
  ): Promise<PreparedAgentExecution>
}

export const portableAgentSkillInputSchema = agentSkillInputSchema
export type PortableAgentSkillResult = AgentSkillResult
