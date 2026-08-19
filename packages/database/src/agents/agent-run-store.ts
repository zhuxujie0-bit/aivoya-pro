import { createHash, randomUUID } from 'node:crypto'

import {
  AGENT_IDS,
  AGENT_SKILL_IDS,
  agentStableStringify,
  agentEvidenceRefSchema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
  computeAgentInputFingerprint as computeSharedAgentInputFingerprint,
  sanitizeAgentErrorMessage,
  toSafeAgentInputSnapshot as toSharedSafeAgentInputSnapshot,
  type AgentEvidenceRef,
  type AgentSkillInput,
  type AgentSkillResult,
} from '@aivoya/contracts'

import { Prisma } from '../generated/prisma/client.js'

type Tx = Prisma.TransactionClient

export const AGENT_RUN_STORE_ERROR_CODES = Object.freeze([
  'AGENT_RUN_VALIDATION',
  'AGENT_RUN_SCOPE_MISMATCH',
  'AGENT_RUN_ACTOR_INACTIVE',
  'AGENT_RUN_JOB_MISMATCH',
  'AGENT_RUN_NOT_FOUND',
  'AGENT_RUN_CONFLICT',
  'AGENT_RUN_ATTEMPT_CONFLICT',
  'AGENT_RUN_PARENT_MISMATCH',
  'AGENT_ARTIFACT_PARENT_MISMATCH',
  'AGENT_ARTIFACT_CONFLICT',
  'AGENT_RUN_NOT_FINISHABLE',
  'AGENT_RUN_AGGREGATION_MISMATCH',
] as const)

export type AgentRunStoreErrorCode = (typeof AGENT_RUN_STORE_ERROR_CODES)[number]

export class AgentRunStoreError extends Error {
  readonly code: AgentRunStoreErrorCode

  constructor(code: AgentRunStoreErrorCode, message: string) {
    super(message)
    this.name = 'AgentRunStoreError'
    this.code = code
  }
}

function fail(code: AgentRunStoreErrorCode, message: string): never {
  throw new AgentRunStoreError(code, message)
}

const TERMINAL_STATUSES = ['completed', 'needs_review', 'stopped', 'failed'] as const
type TerminalStatus = (typeof TERMINAL_STATUSES)[number]

const SNAPSHOT_LIMIT_BYTES = 1_048_576

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/**
 * Content fingerprint of an artifact: SHA-256 over the canonical JSON with
 * stable key ordering. Array order stays significant.
 */
export function computeAgentArtifactFingerprint(canonicalJson: unknown): string {
  return computeAgentCanonicalFingerprint(canonicalJson)
}

/** Fingerprint of the provider-neutral safe input snapshot. */
export function computeAgentInputFingerprint(snapshot: unknown): string {
  return computeSharedAgentInputFingerprint(snapshot)
}

function normalizeInstant(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    fail('AGENT_RUN_VALIDATION', `invalid RFC 3339 instant: ${value}`)
  }
  return date.toISOString()
}

function normalizeEvidenceRefs(refs: readonly AgentEvidenceRef[]): AgentEvidenceRef[] {
  return refs
    .map((ref) => ({
      ...ref,
      capturedAt: normalizeInstant(ref.capturedAt),
      ...(ref.observedAt ? { observedAt: normalizeInstant(ref.observedAt) } : {}),
      ...(ref.expiresAt ? { expiresAt: normalizeInstant(ref.expiresAt) } : {}),
    }))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/**
 * The canonical safe input snapshot persisted for replay: the validated input
 * envelope without the plaintext idempotency key, with instants normalized to
 * UTC milliseconds and evidence refs sorted by id.
 */
export function toSafeAgentInputSnapshot(input: AgentSkillInput) {
  return toSharedSafeAgentInputSnapshot(input)
}

export interface AgentRunRequestIdentity {
  readonly actorId: string
  readonly requestId?: string | undefined
  readonly correlationId?: string | undefined
  readonly contractVersion: string
}

/**
 * Binds actor, agent/contract, profile version + fingerprint, the asOf
 * instant, data, and the normalized evidence set. Retry-mutable run/skill/
 * request/correlation ids and the plaintext idempotency key never contribute.
 */
export function computeAgentRunRequestHash(identity: AgentRunRequestIdentity, input: unknown): string {
  const parsed = agentSkillInputSchema.parse(input)
  return computeAgentCanonicalFingerprint({
    actorId: identity.actorId,
    agentId: parsed.context.agentId,
    contractVersion: identity.contractVersion,
    productProfileVersion: parsed.context.productProfileVersion,
    productProfileFingerprint: parsed.context.productProfileFingerprint,
    asOf: normalizeInstant(parsed.context.asOf),
    data: parsed.data,
    evidenceRefs: normalizeEvidenceRefs(parsed.evidenceRefs),
  })
}

// ---------------------------------------------------------------------------
// Safe error sanitization
// ---------------------------------------------------------------------------

export interface SafeAgentRunError {
  readonly code: string
  readonly message: string
  readonly retryable: boolean
  readonly retryAfterSeconds?: number
}

const SAFE_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/
const FALLBACK_ERROR_CODE = 'AGENT_RUN_INTERNAL'
const FALLBACK_ERROR_MESSAGE = 'Agent run failed.'

// Credential-looking values that follow a bearer/token/key word without an
// assignment separator (e.g. "token tok_secret_1"). The value must contain a
// dash or underscore so plain prose words never match.
const LOOSE_CREDENTIAL_VALUE_PATTERN =
  /\b(bearer|token|api[-_]?key|secret|key|password)\s+([A-Za-z0-9_-]*[_-][A-Za-z0-9_-]+)/gi

function sanitizeErrorMessage(message: string): string {
  return sanitizeAgentErrorMessage(message)
    .replace(LOOSE_CREDENTIAL_VALUE_PATTERN, '$1 [redacted]')
    .slice(0, 2_000)
}

/**
 * Reduces any thrown value to a persistable safe error. Never throws, never
 * keeps prompts, provider payloads, URL queries, authorization values, or
 * token/key/secret material; ordinary business prose is preserved.
 */
export function sanitizeAgentRunError(error: unknown): SafeAgentRunError {
  try {
    const source = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>
    const rawMessage = error instanceof Error ? error.message : source.message
    const message = typeof rawMessage === 'string' && rawMessage.trim().length > 0
      ? sanitizeErrorMessage(rawMessage)
      : FALLBACK_ERROR_MESSAGE
    const rawCode = typeof source.code === 'string' ? source.code.trim() : ''
    const sanitized: { code: string, message: string, retryable: boolean, retryAfterSeconds?: number } = {
      code: SAFE_ERROR_CODE_PATTERN.test(rawCode) ? rawCode : FALLBACK_ERROR_CODE,
      message: message.length > 0 ? message : FALLBACK_ERROR_MESSAGE,
      retryable: source.retryable === true,
    }
    const retryAfter = source.retryAfterSeconds
    if (typeof retryAfter === 'number' && Number.isInteger(retryAfter) && retryAfter >= 1) {
      sanitized.retryAfterSeconds = retryAfter
    }
    return sanitized
  } catch {
    return { code: FALLBACK_ERROR_CODE, message: FALLBACK_ERROR_MESSAGE, retryable: false }
  }
}

// ---------------------------------------------------------------------------
// Local boundary validation helpers (mirror the runtime contract rules so the
// store can validate artifact canonical JSON without widening the contracts
// package surface)
// ---------------------------------------------------------------------------

const SENSITIVE_KEY_PATTERN = new RegExp(
  '^(' + [
    'api[-_]?key',
    'access[-_]?token',
    'refresh[-_]?token',
    'session[-_]?token',
    'private[-_]?key',
    'authorization',
    'cookie',
    'password',
    'secret',
    'credentials?',
    'prompt',
    'system[-_]?prompt',
    'provider[-_]?payload',
    'provider[-_]?response',
  ].join('|') + ')$',
  'i',
)

const SENSITIVE_QUERY_KEY_PATTERN = new RegExp(
  '^(' + [
    'api[-_]?key',
    'access[-_]?token',
    'refresh[-_]?token',
    'private[-_]?key',
    'token',
    'secret',
    'password',
    'key',
    'credential',
    'credentials',
    'sig',
    'signature',
  ].join('|') + ')$',
  'i',
)

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isJsonSafe(value: unknown, seen: Set<object>): boolean {
  if (value === null) return true
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return true
    case 'number':
      return Number.isFinite(value)
    case 'object': {
      if (seen.has(value as object)) return false
      seen.add(value as object)
      if (Array.isArray(value)) return value.every((entry) => isJsonSafe(entry, seen))
      if (!isPlainObject(value)) return false
      return Object.values(value).every((entry) => isJsonSafe(entry, seen))
    }
    default:
      return false
  }
}

function stringCarriesSecretQuery(value: string): boolean {
  if (!value.includes('://') || !value.includes('?')) return false
  const query = value.slice(value.indexOf('?') + 1)
  for (const pair of query.split('&')) {
    const key = pair.split('=', 1)[0]
    if (key && SENSITIVE_QUERY_KEY_PATTERN.test(key)) return true
  }
  return false
}

function containsSensitiveChannel(value: unknown, seen: Set<object>): boolean {
  if (typeof value === 'string') return stringCarriesSecretQuery(value)
  if (typeof value !== 'object' || value === null) return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some((entry) => containsSensitiveChannel(entry, seen))
  if (!isPlainObject(value)) return false
  return Object.entries(value).some(([key, entry]) =>
    SENSITIVE_KEY_PATTERN.test(key) || containsSensitiveChannel(entry, seen))
}

function assertJsonSafeObject(value: unknown, label: string): Record<string, unknown> {
  if (!isPlainObject(value)) fail('AGENT_RUN_VALIDATION', `${label} must be a plain object`)
  if (!isJsonSafe(value, new Set())) fail('AGENT_RUN_VALIDATION', `${label} must be JSON-safe`)
  if (containsSensitiveChannel(value, new Set())) {
    fail('AGENT_RUN_VALIDATION', `${label} must not carry credentials, prompts, or provider payloads`)
  }
  return value
}

function assertUtf8SizeWithin(value: unknown, label: string): void {
  let bytes: number
  try {
    bytes = Buffer.byteLength(JSON.stringify(value), 'utf8')
  } catch {
    fail('AGENT_RUN_VALIDATION', `${label} must be JSON-serializable`)
  }
  if (bytes > SNAPSHOT_LIMIT_BYTES) {
    fail('AGENT_RUN_VALIDATION', `${label} exceeds the 1 MiB foundation limit`)
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    fail('AGENT_RUN_VALIDATION', `${label} must be a UUID`)
  }
  return value
}

function assertBoundedString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') fail('AGENT_RUN_VALIDATION', `${label} must be a string`)
  const trimmed = value.trim()
  if (trimmed.length < 1 || trimmed.length > max) {
    fail('AGENT_RUN_VALIDATION', `${label} must be 1-${max} characters`)
  }
  return trimmed
}

function parseInstant(value: unknown, label: string): Date {
  if (typeof value !== 'string') fail('AGENT_RUN_VALIDATION', `${label} must be an RFC 3339 string`)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) fail('AGENT_RUN_VALIDATION', `${label} must be an RFC 3339 string`)
  return date
}

function parseSkillInput(input: unknown): AgentSkillInput {
  const parsed = agentSkillInputSchema.safeParse(input)
  if (!parsed.success) fail('AGENT_RUN_VALIDATION', 'skill input violates the runtime contract')
  return parsed.data
}

function parseSkillResult(result: unknown): AgentSkillResult {
  const parsed = agentSkillResultSchema.safeParse(result)
  if (!parsed.success) fail('AGENT_RUN_VALIDATION', 'skill result violates the runtime contract')
  return parsed.data
}

function assertEvidenceTenant(refs: readonly AgentEvidenceRef[], tenantId: string): void {
  for (const ref of refs) {
    if (ref.tenantId !== tenantId) {
      fail('AGENT_RUN_SCOPE_MISMATCH', 'evidence tenant does not match the trusted run tenant')
    }
  }
}

function assertTrustedRunScope(
  run: { actorId: string, requestId: string },
  context: AgentRunContextScope,
): void {
  if (run.actorId !== context.actorId || run.requestId !== context.requestId) {
    fail('AGENT_RUN_SCOPE_MISMATCH', 'run provenance disagrees with the trusted worker context')
  }
}

// ---------------------------------------------------------------------------
// Store API types
// ---------------------------------------------------------------------------

export interface AgentRunContextScope {
  readonly tenantId: string
  readonly actorId: string
  readonly requestId: string
}

export interface AgentRunDraft {
  readonly agentRunId: string
  readonly agentId: string
  readonly contractVersion: string
  readonly schemaVersion: string
  readonly idempotencyKey: string
  readonly backgroundJobId: string
  readonly correlationId?: string
  readonly input: unknown
}

export interface AgentSkillRunStart {
  readonly agentRunId: string
  readonly skillRunId: string
  readonly skillId: string
  readonly skillVersion: string
  readonly attempt: number
  readonly input: unknown
  readonly startedAt: string
  readonly parentSkillRunId?: string
}

export type AgentSkillRunStartWithoutAttempt = Omit<AgentSkillRunStart, 'attempt'>

export interface AgentSkillRunFinish {
  readonly agentRunId: string
  readonly skillRunId: string
  readonly result: unknown
  readonly completedAt: string
}

export interface AgentRunFinish {
  readonly agentRunId: string
  readonly status: string
  readonly completedAt: string
  readonly error?: unknown
}

export interface AgentArtifactDraft {
  readonly artifactId: string
  readonly agentRunId: string
  readonly skillRunId: string | null
  readonly artifactKey: string
  readonly artifactType: string
  readonly artifactVersion: string
  readonly schemaVersion: string
  readonly status: string
  readonly canonicalJson: unknown
  readonly nativeFingerprint?: string
  readonly parentArtifactId?: string | null
  readonly evidenceRefs: unknown
}

export interface AgentJobClaim {
  readonly jobId: string
  readonly generation: number
  readonly attemptNumber: number
}

export interface AgentJobExecutionContext {
  readonly tenantId: string
  readonly actorId: string
  readonly requestId: string
  readonly correlationId?: string
}

// ---------------------------------------------------------------------------
// AgentRunStore
// ---------------------------------------------------------------------------

export class AgentRunStore {
  async createRun(
    tx: Tx,
    context: AgentRunContextScope,
    draft: AgentRunDraft,
  ): Promise<{ replayed: boolean, runId: string }> {
    if (!AGENT_IDS.includes(draft.agentId as (typeof AGENT_IDS)[number])) {
      fail('AGENT_RUN_VALIDATION', 'unknown agent id')
    }
    if (!/^[\x20-\x7E]{1,128}$/.test(draft.idempotencyKey)) {
      fail('AGENT_RUN_VALIDATION', 'idempotency key must be printable ASCII of 1-128 characters')
    }
    const input = parseSkillInput(draft.input)
    if (input.context.agentId !== draft.agentId) {
      fail('AGENT_RUN_VALIDATION', 'draft agent id disagrees with the input context')
    }
    if (input.context.idempotencyKey !== draft.idempotencyKey) {
      fail('AGENT_RUN_VALIDATION', 'draft idempotency key disagrees with the input context')
    }
    assertUuid(draft.agentRunId, 'agentRunId')
    if (draft.agentRunId !== input.context.agentRunId) {
      fail('AGENT_RUN_VALIDATION', 'draft run id disagrees with the input context run id')
    }
    if (input.context.tenantId !== context.tenantId || input.context.actorId !== context.actorId) {
      fail('AGENT_RUN_SCOPE_MISMATCH', 'run scope disagrees with the trusted context')
    }
    const contractVersion = assertBoundedString(draft.contractVersion, 'contractVersion', 128)
    const schemaVersion = assertBoundedString(draft.schemaVersion, 'schemaVersion', 128)
    assertUuid(draft.backgroundJobId, 'backgroundJobId')
    if (draft.correlationId !== undefined) assertUuid(draft.correlationId, 'correlationId')

    const membership = await tx.membership.findFirst({
      where: { tenantId: context.tenantId, userId: context.actorId },
      select: { status: true },
    })
    if (!membership || membership.status !== 'ACTIVE') {
      fail('AGENT_RUN_ACTOR_INACTIVE', 'run actor has no ACTIVE membership in the tenant')
    }
    const job = await tx.backgroundJob.findFirst({
      where: { tenantId: context.tenantId, id: draft.backgroundJobId },
      select: { requestedById: true, requestId: true, correlationId: true },
    })
    if (
      !job
      || job.requestedById !== context.actorId
      || job.requestId !== context.requestId
      || (job.correlationId ?? null) !== (draft.correlationId ?? null)
    ) {
      fail('AGENT_RUN_JOB_MISMATCH', 'background job binding does not match the run provenance')
    }

    const idempotencyScope = `agent-run:${draft.agentId}:${contractVersion}`
    const idempotencyKeyHash = sha256Hex(input.context.idempotencyKey)
    const snapshot = toSafeAgentInputSnapshot(input)
    const requestHash = computeAgentRunRequestHash({
      actorId: context.actorId,
      requestId: context.requestId,
      correlationId: draft.correlationId,
      contractVersion,
    }, input)

    const existing = await tx.agentRunLegacy.findFirst({
      where: { tenantId: context.tenantId, idempotencyScope, idempotencyKeyHash },
    })
    if (existing) {
      if (existing.requestHash !== requestHash) {
        fail('AGENT_RUN_CONFLICT', 'idempotent replay carries a changed business request')
      }
      return { replayed: true, runId: existing.id }
    }

    await tx.agentRunLegacy.create({
      data: {
        id: draft.agentRunId,
        tenantId: context.tenantId,
        actorId: context.actorId,
        agentId: draft.agentId,
        contractVersion,
        schemaVersion,
        idempotencyScope,
        idempotencyKeyHash,
        requestHash,
        inputFingerprint: computeAgentInputFingerprint(snapshot),
        safeInputSnapshot: snapshot as Prisma.InputJsonValue,
        productProfileVersion: input.context.productProfileVersion,
        productProfileFingerprint: input.context.productProfileFingerprint,
        status: 'running',
        asOf: new Date(input.context.asOf),
        requestId: context.requestId,
        correlationId: draft.correlationId ?? null,
        backgroundJobId: draft.backgroundJobId,
      },
    })
    return { replayed: false, runId: draft.agentRunId }
  }

  async getRun(tx: Tx, agentRunId: string) {
    return tx.agentRunLegacy.findFirst({ where: { id: agentRunId } })
  }

  async startOrReplaySkillRun(
    tx: Tx,
    context: AgentRunContextScope,
    start: AgentSkillRunStartWithoutAttempt,
  ): Promise<{ replayed: boolean, skillRunId: string, attempt: number }> {
    assertUuid(start.agentRunId, 'agentRunId')
    assertUuid(start.skillRunId, 'skillRunId')

    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`${context.tenantId}:${start.agentRunId}:${start.skillId}`}, 0)
      ) IS NULL AS locked
    `

    const existing = await tx.agentSkillRun.findFirst({
      where: { tenantId: context.tenantId, id: start.skillRunId },
      select: { agentRunId: true, skillId: true, attempt: true },
    })
    if (existing && (existing.agentRunId !== start.agentRunId || existing.skillId !== start.skillId)) {
      fail('AGENT_RUN_CONFLICT', 'skill run id is already bound to another run or skill')
    }
    const latest = existing ?? await tx.agentSkillRun.findFirst({
      where: {
        tenantId: context.tenantId,
        agentRunId: start.agentRunId,
        skillId: start.skillId,
      },
      orderBy: { attempt: 'desc' },
      select: { attempt: true },
    })
    const attempt = existing?.attempt ?? ((latest?.attempt ?? 0) + 1)
    const result = await this.startSkillRun(tx, context, { ...start, attempt })
    return { ...result, attempt }
  }

  async startSkillRun(
    tx: Tx,
    context: AgentRunContextScope,
    start: AgentSkillRunStart,
  ): Promise<{ replayed: boolean, skillRunId: string }> {
    if (!AGENT_SKILL_IDS.includes(start.skillId as (typeof AGENT_SKILL_IDS)[number])) {
      fail('AGENT_RUN_VALIDATION', 'unknown skill id')
    }
    if (!Number.isInteger(start.attempt) || start.attempt < 1) {
      fail('AGENT_RUN_VALIDATION', 'attempt must be a positive integer')
    }
    const rawInputTenant = isPlainObject(start.input) && isPlainObject(start.input.context)
      ? (start.input.context as Record<string, unknown>).tenantId
      : undefined
    if (typeof rawInputTenant === 'string' && rawInputTenant !== context.tenantId) {
      fail('AGENT_RUN_SCOPE_MISMATCH', 'skill input tenant disagrees with the trusted context')
    }
    const input = parseSkillInput(start.input)
    if (input.context.tenantId !== context.tenantId) {
      fail('AGENT_RUN_SCOPE_MISMATCH', 'skill input tenant disagrees with the trusted context')
    }
    if (input.context.actorId !== context.actorId) {
      fail('AGENT_RUN_SCOPE_MISMATCH', 'skill input actor disagrees with the trusted context')
    }
    assertUuid(start.skillRunId, 'skillRunId')
    assertUuid(start.agentRunId, 'agentRunId')
    if (input.context.agentRunId !== start.agentRunId || input.context.skillRunId !== start.skillRunId) {
      fail('AGENT_RUN_VALIDATION', 'skill input run identity disagrees with the start request')
    }
    if (!start.skillId.startsWith(`${input.context.agentId}/`)) {
      fail('AGENT_RUN_VALIDATION', 'skill does not belong to the run agent')
    }
    const skillVersion = assertBoundedString(start.skillVersion, 'skillVersion', 128)
    const startedAt = parseInstant(start.startedAt, 'startedAt')
    if (start.parentSkillRunId !== undefined) {
      assertUuid(start.parentSkillRunId, 'parentSkillRunId')
      if (start.parentSkillRunId === start.skillRunId) {
        fail('AGENT_RUN_PARENT_MISMATCH', 'skill run cannot parent itself')
      }
    }

    const run = await tx.agentRunLegacy.findFirst({
      where: { tenantId: context.tenantId, id: start.agentRunId },
      select: { id: true, actorId: true, requestId: true, agentId: true, status: true },
    })
    if (!run) fail('AGENT_RUN_NOT_FOUND', 'agent run not found')
    assertTrustedRunScope(run, context)
    if (!start.skillId.startsWith(`${run.agentId}/`)) {
      fail('AGENT_RUN_VALIDATION', 'skill does not belong to the run agent')
    }

    if (start.parentSkillRunId !== undefined) {
      const parent = await tx.agentSkillRun.findFirst({
        where: { tenantId: context.tenantId, id: start.parentSkillRunId },
        select: { agentRunId: true },
      })
      if (!parent || parent.agentRunId !== start.agentRunId) {
        fail('AGENT_RUN_PARENT_MISMATCH', 'parent skill run must exist in the same tenant and run')
      }
    }

    const snapshot = toSafeAgentInputSnapshot(input)
    const inputFingerprint = computeAgentInputFingerprint(snapshot)

    const attempts = await tx.agentSkillRun.findMany({
      where: { tenantId: context.tenantId, agentRunId: start.agentRunId, skillId: start.skillId },
      orderBy: { attempt: 'desc' },
    })
    const maxAttempt = attempts[0]?.attempt ?? 0
    if (start.attempt <= maxAttempt) {
      const existing = attempts.find((row) => row.attempt === start.attempt)!
      if (
        existing.id === start.skillRunId
        && existing.skillVersion === skillVersion
        && existing.inputFingerprint === inputFingerprint
        && existing.startedAt.getTime() === startedAt.getTime()
      ) {
        return { replayed: true, skillRunId: existing.id }
      }
      fail('AGENT_RUN_CONFLICT', 'attempt replay carries changed content')
    }
    if (start.attempt > maxAttempt + 1) {
      fail('AGENT_RUN_ATTEMPT_CONFLICT', 'attempts must advance by exactly one')
    }
    if (attempts.some((row) => row.status === 'running')) {
      fail('AGENT_RUN_ATTEMPT_CONFLICT', 'another attempt is still running for this skill')
    }

    await tx.agentSkillRun.create({
      data: {
        id: start.skillRunId,
        tenantId: context.tenantId,
        agentRunId: start.agentRunId,
        parentSkillRunId: start.parentSkillRunId ?? null,
        skillId: start.skillId,
        skillVersion,
        inputFingerprint,
        safeInputSnapshot: snapshot as Prisma.InputJsonValue,
        attempt: start.attempt,
        status: 'running',
        nextHandoffs: [] as Prisma.InputJsonValue,
        startedAt,
      },
    })
    return { replayed: false, skillRunId: start.skillRunId }
  }

  async getSkillRun(tx: Tx, skillRunId: string) {
    return tx.agentSkillRun.findFirst({ where: { id: skillRunId } })
  }

  async finishSkillRun(
    tx: Tx,
    context: AgentRunContextScope,
    finish: AgentSkillRunFinish,
  ): Promise<{ replayed: boolean, primaryArtifactId: string }> {
    const result = parseSkillResult(finish.result)
    assertEvidenceTenant(result.evidenceRefs, context.tenantId)
    const completedAt = parseInstant(finish.completedAt, 'completedAt')

    const run = await tx.agentRunLegacy.findFirst({
      where: { tenantId: context.tenantId, id: finish.agentRunId },
      select: { actorId: true, requestId: true },
    })
    if (!run) fail('AGENT_RUN_NOT_FOUND', 'agent run not found')
    assertTrustedRunScope(run, context)
    const skillRun = await tx.agentSkillRun.findFirst({
      where: { tenantId: context.tenantId, id: finish.skillRunId, agentRunId: finish.agentRunId },
    })
    if (!skillRun) fail('AGENT_RUN_NOT_FOUND', 'agent skill run not found')
    if (result.skillId !== skillRun.skillId) {
      fail('AGENT_RUN_SCOPE_MISMATCH', 'result skill identity disagrees with the persisted skill run')
    }
    const safeError = result.error ? sanitizeAgentRunError(result.error) : null
    const storedResult = {
      ...result,
      ...(result.error ? { error: safeError } : {}),
    }

    if (skillRun.status !== 'running') {
      const artifact = skillRun.primaryArtifactId
        ? await tx.agentArtifact.findFirst({ where: { tenantId: context.tenantId, id: skillRun.primaryArtifactId } })
        : null
      if (
        artifact
        && skillRun.status === result.status
        && skillRun.completedAt?.getTime() === completedAt.getTime()
        && agentStableStringify(artifact.canonicalJson) === agentStableStringify(storedResult)
      ) {
        return { replayed: true, primaryArtifactId: artifact.id }
      }
      fail('AGENT_RUN_CONFLICT', 'terminal skill replay carries a changed result')
    }

    const primaryArtifactId = randomUUID()
    const evidenceRefs = normalizeEvidenceRefs(result.evidenceRefs)
    await tx.agentArtifact.create({
      data: {
        id: primaryArtifactId,
        tenantId: context.tenantId,
        agentRunId: finish.agentRunId,
        agentSkillRunId: finish.skillRunId,
        artifactKey: `skill-result:${skillRun.skillId}:${skillRun.attempt}`,
        artifactType: 'skill_result',
        artifactVersion: skillRun.skillVersion,
        schemaVersion: 'agent-skill-result/1',
        contentFingerprint: computeAgentArtifactFingerprint(storedResult),
        nativeFingerprint: null,
        status: 'final',
        canonicalJson: storedResult as Prisma.InputJsonValue,
      },
    })
    for (const ref of evidenceRefs) {
      await tx.agentArtifactEvidence.create({
        data: {
          id: randomUUID(),
          tenantId: context.tenantId,
          artifactId: primaryArtifactId,
          evidenceId: ref.id,
          referenceKind: ref.referenceKind,
          sourceType: ref.sourceType,
          sourceId: ref.sourceId,
          claim: ref.claim,
          capturedAt: new Date(ref.capturedAt),
          observedAt: ref.observedAt ? new Date(ref.observedAt) : null,
          expiresAt: ref.expiresAt ? new Date(ref.expiresAt) : null,
          confidence: ref.confidence,
          critical: ref.critical ?? false,
        },
      })
    }
    await tx.agentSkillRun.update({
      where: { id: skillRun.id },
      data: {
        status: result.status,
        primaryArtifactId,
        durationMs: result.telemetry.durationMs,
        toolCalls: result.telemetry.toolCalls,
        modelVersion: result.telemetry.modelVersion,
        promptVersion: result.telemetry.promptVersion,
        nextHandoffs: result.nextHandoffs as Prisma.InputJsonValue,
        safeError: safeError === null ? Prisma.DbNull : (safeError as unknown as Prisma.InputJsonValue),
        completedAt,
      },
    })
    return { replayed: false, primaryArtifactId }
  }

  async finishRun(
    tx: Tx,
    context: AgentRunContextScope,
    finish: AgentRunFinish,
  ): Promise<{ replayed: boolean }> {
    if (!TERMINAL_STATUSES.includes(finish.status as TerminalStatus)) {
      fail('AGENT_RUN_VALIDATION', 'run finish status must be a terminal business status')
    }
    const completedAt = parseInstant(finish.completedAt, 'completedAt')
    const safeError = finish.error !== undefined ? sanitizeAgentRunError(finish.error) : null

    const run = await tx.agentRunLegacy.findFirst({
      where: { tenantId: context.tenantId, id: finish.agentRunId },
    })
    if (!run) fail('AGENT_RUN_NOT_FOUND', 'agent run not found')
    assertTrustedRunScope(run, context)

    if (run.status !== 'running') {
      if (run.status === finish.status
        && run.completedAt?.getTime() === completedAt.getTime()) {
        return { replayed: true }
      }
      fail('AGENT_RUN_CONFLICT', 'terminal run replay carries a changed outcome')
    }

    const skills = await tx.agentSkillRun.findMany({
      where: { tenantId: context.tenantId, agentRunId: finish.agentRunId },
      orderBy: [{ skillId: 'asc' }, { attempt: 'desc' }],
    })
    const latestBySkill = new Map<string, string>()
    for (const skill of skills) {
      if (!latestBySkill.has(skill.skillId)) latestBySkill.set(skill.skillId, skill.status)
    }
    const latestStatuses = [...latestBySkill.values()]
    if (latestStatuses.length === 0 || latestStatuses.some((status) => status === 'running')) {
      fail('AGENT_RUN_NOT_FINISHABLE', 'run has no skills or still has running skills')
    }
    const computed: TerminalStatus = latestStatuses.includes('failed')
      ? 'failed'
      : latestStatuses.includes('needs_review')
        ? 'needs_review'
        : latestStatuses.includes('stopped')
          ? 'stopped'
          : 'completed'
    if (computed !== finish.status) {
      fail('AGENT_RUN_AGGREGATION_MISMATCH', 'requested run status disagrees with the aggregated skills')
    }

    const updated = await tx.agentRunLegacy.updateMany({
      where: { id: run.id, tenantId: context.tenantId, status: 'running' },
      data: {
        status: finish.status,
        completedAt,
        safeError: safeError === null ? Prisma.DbNull : (safeError as unknown as Prisma.InputJsonValue),
      },
    })
    if (updated.count === 1) return { replayed: false }

    const settled = await tx.agentRunLegacy.findFirst({ where: { tenantId: context.tenantId, id: run.id } })
    if (settled && settled.status === finish.status
      && settled.completedAt?.getTime() === completedAt.getTime()) {
      return { replayed: true }
    }
    fail('AGENT_RUN_CONFLICT', 'concurrent run finish settled with a different outcome')
  }

  async findArtifactStorageId(
    tx: Tx,
    context: AgentRunContextScope,
    identity: {
      readonly agentRunId: string
      readonly artifactKey: string
      readonly artifactVersion: string
    },
  ): Promise<string | null> {
    assertUuid(identity.agentRunId, 'agentRunId')
    const artifactKey = assertBoundedString(identity.artifactKey, 'artifactKey', 160)
    const artifactVersion = assertBoundedString(identity.artifactVersion, 'artifactVersion', 128)
    const artifact = await tx.agentArtifact.findFirst({
      where: {
        tenantId: context.tenantId,
        agentRunId: identity.agentRunId,
        artifactKey,
        artifactVersion,
      },
      select: { id: true },
    })
    return artifact?.id ?? null
  }

  async appendArtifact(
    tx: Tx,
    context: AgentRunContextScope,
    draft: AgentArtifactDraft,
  ): Promise<{ replayed: boolean, artifactId: string }> {
    assertUuid(draft.artifactId, 'artifactId')
    assertUuid(draft.agentRunId, 'agentRunId')
    if (draft.skillRunId !== null) assertUuid(draft.skillRunId, 'skillRunId')
    const artifactKey = assertBoundedString(draft.artifactKey, 'artifactKey', 160)
    const artifactType = assertBoundedString(draft.artifactType, 'artifactType', 96)
    const artifactVersion = assertBoundedString(draft.artifactVersion, 'artifactVersion', 128)
    const schemaVersion = assertBoundedString(draft.schemaVersion, 'schemaVersion', 128)
    const status = assertBoundedString(draft.status, 'status', 32)
    const canonicalJson = assertJsonSafeObject(draft.canonicalJson, 'canonicalJson')
    assertUtf8SizeWithin(canonicalJson, 'canonicalJson')
    const nativeFingerprint = draft.nativeFingerprint === undefined
      ? null
      : assertBoundedString(draft.nativeFingerprint, 'nativeFingerprint', 128)
    if (draft.parentArtifactId !== undefined && draft.parentArtifactId !== null) {
      assertUuid(draft.parentArtifactId, 'parentArtifactId')
      if (draft.parentArtifactId === draft.artifactId) {
        fail('AGENT_ARTIFACT_PARENT_MISMATCH', 'artifact cannot parent itself')
      }
    }
    const evidenceRefs = parseArtifactEvidenceRefs(draft.evidenceRefs)
    assertEvidenceTenant(evidenceRefs, context.tenantId)

    const run = await tx.agentRunLegacy.findFirst({
      where: { tenantId: context.tenantId, id: draft.agentRunId },
      select: { id: true, actorId: true, requestId: true },
    })
    if (!run) fail('AGENT_RUN_NOT_FOUND', 'agent run not found')
    assertTrustedRunScope(run, context)
    if (draft.skillRunId !== null) {
      const skillRun = await tx.agentSkillRun.findFirst({
        where: { tenantId: context.tenantId, id: draft.skillRunId, agentRunId: draft.agentRunId },
        select: { id: true },
      })
      if (!skillRun) fail('AGENT_RUN_NOT_FOUND', 'agent skill run not found')
    }
    if (draft.parentArtifactId !== undefined && draft.parentArtifactId !== null) {
      const parent = await tx.agentArtifact.findFirst({
        where: { tenantId: context.tenantId, id: draft.parentArtifactId },
        select: { id: true },
      })
      if (!parent) fail('AGENT_ARTIFACT_PARENT_MISMATCH', 'parent artifact must exist in the same tenant')
    }

    const contentFingerprint = computeAgentArtifactFingerprint(canonicalJson)
    const existing = await tx.agentArtifact.findFirst({
      where: {
        tenantId: context.tenantId,
        OR: [
          { id: draft.artifactId },
          { agentRunId: draft.agentRunId, artifactKey, artifactVersion },
        ],
      },
    })
    if (existing) {
      const existingEvidence = await tx.agentArtifactEvidence.findMany({
        where: { tenantId: context.tenantId, artifactId: existing.id },
      })
      const matches = existing.id === draft.artifactId
        && existing.agentRunId === draft.agentRunId
        && existing.artifactKey === artifactKey
        && existing.artifactVersion === artifactVersion
        && existing.artifactType === artifactType
        && existing.schemaVersion === schemaVersion
        && existing.status === status
        && (existing.agentSkillRunId ?? null) === (draft.skillRunId ?? null)
        && (existing.parentArtifactId ?? null) === (draft.parentArtifactId ?? null)
        && (existing.nativeFingerprint ?? null) === nativeFingerprint
        && existing.contentFingerprint === contentFingerprint
        && agentStableStringify(existing.canonicalJson) === agentStableStringify(canonicalJson)
        && evidenceRowsMatchRefs(existingEvidence, evidenceRefs)
      if (!matches) fail('AGENT_ARTIFACT_CONFLICT', 'artifact replay carries changed content')
      return { replayed: true, artifactId: existing.id }
    }

    await tx.agentArtifact.create({
      data: {
        id: draft.artifactId,
        tenantId: context.tenantId,
        agentRunId: draft.agentRunId,
        agentSkillRunId: draft.skillRunId,
        parentArtifactId: draft.parentArtifactId ?? null,
        artifactKey,
        artifactType,
        artifactVersion,
        schemaVersion,
        contentFingerprint,
        nativeFingerprint,
        status,
        canonicalJson: canonicalJson as Prisma.InputJsonValue,
      },
    })
    for (const ref of evidenceRefs) {
      await tx.agentArtifactEvidence.create({
        data: {
          id: randomUUID(),
          tenantId: context.tenantId,
          artifactId: draft.artifactId,
          evidenceId: ref.id,
          referenceKind: ref.referenceKind,
          sourceType: ref.sourceType,
          sourceId: ref.sourceId,
          claim: ref.claim,
          capturedAt: new Date(ref.capturedAt),
          observedAt: ref.observedAt ? new Date(ref.observedAt) : null,
          expiresAt: ref.expiresAt ? new Date(ref.expiresAt) : null,
          confidence: ref.confidence,
          critical: ref.critical ?? false,
        },
      })
    }
    return { replayed: false, artifactId: draft.artifactId }
  }

  async getArtifact(tx: Tx, artifactId: string) {
    return tx.agentArtifact.findFirst({ where: { id: artifactId } })
  }

  async jobExecutionContext(tx: Tx, claim: AgentJobClaim): Promise<AgentJobExecutionContext> {
    if (!Number.isInteger(claim.generation) || claim.generation < 0
      || !Number.isInteger(claim.attemptNumber) || claim.attemptNumber < 1) {
      fail('AGENT_RUN_JOB_MISMATCH', 'claim identity must be a valid generation and attempt')
    }
    assertUuid(claim.jobId, 'jobId')
    const rows = await tx.$queryRaw<Array<{
      tenant_id: string
      actor_id: string
      request_id: string
      correlation_id: string | null
    }>>`
      SELECT * FROM app_private.agent_job_execution_context(
        ${claim.jobId}::uuid, ${claim.generation}, ${claim.attemptNumber}
      )
    `
    if (rows.length !== 1) {
      fail('AGENT_RUN_JOB_MISMATCH', 'no claimed running job matches the claim identity')
    }
    const row = rows[0]!
    return {
      tenantId: row.tenant_id,
      actorId: row.actor_id,
      requestId: row.request_id,
      ...(row.correlation_id ? { correlationId: row.correlation_id } : {}),
    }
  }

  /**
   * Commit-time claim fence for worker-owned domain writes. The stable
   * provenance function above deliberately performs a read-only lookup; it
   * is not sufficient once preparation can race a reclaim. The owner-owned
   * SECURITY DEFINER fence locks the exact BackgroundJob and unfinished
   * JobAttempt rows and checks every claim field while those locks are held
   * until the surrounding transaction commits. The worker receives only the
   * narrow function EXECUTE grant; it never receives table UPDATE privilege.
   */
  async fenceJobExecutionContext(tx: Tx, claim: AgentJobClaim): Promise<AgentJobExecutionContext> {
    if (!Number.isInteger(claim.generation) || claim.generation < 0
      || !Number.isInteger(claim.attemptNumber) || claim.attemptNumber < 1) {
      fail('AGENT_RUN_JOB_MISMATCH', 'claim identity must be a valid generation and attempt')
    }
    assertUuid(claim.jobId, 'jobId')
    const rows = await tx.$queryRaw<Array<{
      tenant_id: string
      actor_id: string
      request_id: string
      correlation_id: string | null
    }>>`
      SELECT * FROM app_private.agent_job_execution_fence(
        ${claim.jobId}::uuid, ${claim.generation}, ${claim.attemptNumber}
      )
    `
    if (rows.length !== 1) {
      fail('AGENT_RUN_JOB_MISMATCH', 'no claimed running job matches the locked commit fence')
    }
    const row = rows[0]!
    return {
      tenantId: row.tenant_id,
      actorId: row.actor_id,
      requestId: row.request_id,
      ...(row.correlation_id ? { correlationId: row.correlation_id } : {}),
    }
  }
}

function parseArtifactEvidenceRefs(value: unknown): AgentEvidenceRef[] {
  if (!Array.isArray(value) || value.length > 100) {
    fail('AGENT_RUN_VALIDATION', 'evidenceRefs must be an array of at most 100 refs')
  }
  const refs = value.map((entry) => {
    const parsed = agentEvidenceRefSchema.safeParse(entry)
    if (!parsed.success) fail('AGENT_RUN_VALIDATION', 'artifact evidence ref violates the runtime contract')
    return parsed.data
  })
  const ids = new Set<string>()
  for (const ref of refs) {
    if (ids.has(ref.id)) fail('AGENT_RUN_VALIDATION', 'duplicate evidence id in one artifact')
    ids.add(ref.id)
  }
  return normalizeEvidenceRefs(refs)
}

interface EvidenceRowView {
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
}

function evidenceRowsMatchRefs(rows: EvidenceRowView[], refs: readonly AgentEvidenceRef[]): boolean {
  const normalizeRow = (row: EvidenceRowView) => ({
    id: row.evidenceId,
    referenceKind: row.referenceKind,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    claim: row.claim,
    capturedAt: row.capturedAt.toISOString(),
    observedAt: row.observedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    confidence: row.confidence,
    critical: row.critical,
  })
  const normalizeRef = (ref: AgentEvidenceRef) => ({
    id: ref.id,
    referenceKind: ref.referenceKind,
    sourceType: ref.sourceType,
    sourceId: ref.sourceId,
    claim: ref.claim,
    capturedAt: normalizeInstant(ref.capturedAt),
    observedAt: ref.observedAt ? normalizeInstant(ref.observedAt) : null,
    expiresAt: ref.expiresAt ? normalizeInstant(ref.expiresAt) : null,
    confidence: ref.confidence,
    critical: ref.critical ?? false,
  })
  const left = rows.map(normalizeRow).sort((a, b) => (a.id < b.id ? -1 : 1))
  const right = refs.map(normalizeRef).sort((a, b) => (a.id < b.id ? -1 : 1))
  return agentStableStringify(left) === agentStableStringify(right)
}
