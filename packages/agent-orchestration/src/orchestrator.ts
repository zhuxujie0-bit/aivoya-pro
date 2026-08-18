import { randomUUID } from 'node:crypto'
import { access, lstat, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import {
  agentIdSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillIdSchema,
  agentStableStringify,
  computeAgentCanonicalFingerprint,
  sanitizeAgentErrorMessage,
  type AgentEvidenceRef,
  type AgentId,
  type AgentRunContext,
  type AgentSkillId,
  type AgentSkillResult,
  type SkillResultStatus,
} from '@aivoya/contracts'
import {
  parsePreparedAgentExecutionForScope,
  preparedAgentExecutionSchema,
  type PortableAgentModuleRegistry,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentDomainMutation,
} from '@aivoya/agent-portable-runtime'

export const CHAIN_DEFINITION_SCHEMA_VERSION = 'agent-chain-definition/1' as const
export const CHAIN_RUN_SCHEMA_VERSION = 'agent-chain-run/1' as const
export const CHAIN_DIFFERENCES_SCHEMA_VERSION = 'agent-chain-differences/1' as const

type JsonPrimitive = string | number | boolean | null
export type ChainTemplateValue = JsonPrimitive | ChainSourceReference | {
  [key: string]: ChainTemplateValue
} | ChainTemplateValue[]

export interface WorkflowSourceReference {
  $from: 'workflow'
  path?: string[]
}

export interface StepSourceReference {
  $from: 'step'
  stepId: string
  path?: string[]
}

export interface ApprovalSourceReference {
  $from: 'approval'
  approvalKey: string
  path?: string[]
}

export type ChainSourceReference = WorkflowSourceReference | StepSourceReference | ApprovalSourceReference

export interface PortableChainStepExpectation {
  status: SkillResultStatus
  data: Record<string, unknown>
}

export interface PortableChainStepDefinition {
  stepId: string
  agentId: AgentId
  skillId: AgentSkillId
  input: Record<string, ChainTemplateValue>
  waitForApproval?: string
  requiresApproval?: string
  expected?: PortableChainStepExpectation
}

export type PortableChainStatus =
  | 'running'
  | 'waiting_approval'
  | 'waiting_review'
  | 'stopped'
  | 'failed'
  | 'completed'

export interface PortableChainDefinition {
  schemaVersion: typeof CHAIN_DEFINITION_SCHEMA_VERSION
  chainId: string
  version: string
  steps: PortableChainStepDefinition[]
  expectedFinalStatus?: Exclude<PortableChainStatus, 'running'>
}

export interface PortableChainContext {
  tenantId: string
  actorId: string
  productProfileVersion: string
  productProfileFingerprint: string
  asOf: string
}

export interface PortableChainRunRequest {
  definition: PortableChainDefinition
  workflowRunId: string
  context: PortableChainContext
  input: Record<string, unknown>
  approvals?: Record<string, Record<string, unknown>>
  moduleRegistry: PortableAgentModuleRegistry
  ports: PortableReadPorts
  outputRoot: string
  evidenceRefs?: AgentEvidenceRef[]
}

export interface ChainStepRecord {
  stepId: string
  agentId: AgentId
  skillId: AgentSkillId
  moduleVersion: string
  inputFingerprint: string
  result: AgentSkillResult
  artifacts: PreparedAgentArtifact[]
  domainMutations: PreparedAgentDomainMutation[]
  evidenceProjections: AgentEvidenceRef[]
}

export type ChainTerminal =
  | { kind: 'completed' }
  | { kind: 'waiting_approval', stepId: string, approvalKey: string, reason: string }
  | { kind: 'waiting_review', stepId: string, reason: Record<string, unknown> }
  | { kind: 'stopped', stepId: string, reason: Record<string, unknown> }
  | { kind: 'failed', stepId: string, error: { code: string, message: string, retryable: boolean } }

export type ChainDifference =
  | { path: string, kind: 'missing_actual', expected: unknown }
  | { path: string, kind: 'unexpected_actual', actual: unknown }
  | { path: string, kind: 'value_mismatch', expected: unknown, actual: unknown }

export interface PortableChainRunRecord {
  schemaVersion: typeof CHAIN_RUN_SCHEMA_VERSION
  chainId: string
  chainVersion: string
  definitionFingerprint: string
  workflowRunId: string
  requestFingerprint: string
  status: PortableChainStatus
  currentStepId?: string
  steps: ChainStepRecord[]
  terminal?: ChainTerminal
  differences: ChainDifference[]
}

export interface PortableChainRunResult {
  record: PortableChainRunRecord
  replayed: boolean
  recordPath: string
  differencesPath: string
}

interface DifferenceDocument {
  schemaVersion: typeof CHAIN_DIFFERENCES_SCHEMA_VERSION
  chainId: string
  workflowRunId: string
  differences: ChainDifference[]
}

const IDENTIFIER_PATTERN = /^[a-z0-9][a-z0-9._:-]*$/i

export class ChainDefinitionError extends Error {
  readonly code = 'invalid_chain_definition'

  constructor(message: string) {
    super(message)
    this.name = 'ChainDefinitionError'
  }
}

export class ChainRunConflictError extends Error {
  readonly code = 'chain_run_conflict'

  constructor(message: string) {
    super(message)
    this.name = 'ChainRunConflictError'
  }
}

export class ChainRunLockedError extends Error {
  readonly code = 'chain_run_locked'

  constructor() {
    super('chain run is already being advanced')
    this.name = 'ChainRunLockedError'
  }
}

function assertIdentifier(value: string, label: string): void {
  if (value.length === 0 || value.length > 256 || !IDENTIFIER_PATTERN.test(value)) {
    throw new ChainDefinitionError(`${label} must be a stable identifier`)
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isSourceReference(value: unknown): value is ChainSourceReference {
  if (!isPlainObject(value) || typeof value.$from !== 'string') return false
  if (value.$from === 'workflow') return true
  if (value.$from === 'step') return typeof value.stepId === 'string'
  if (value.$from === 'approval') return typeof value.approvalKey === 'string'
  return false
}

function validatePath(path: unknown, label: string): void {
  if (path === undefined) return
  if (!Array.isArray(path) || path.some((segment) => typeof segment !== 'string' || segment.length === 0)) {
    throw new ChainDefinitionError(`${label} path must contain non-empty string segments`)
  }
}

function validateTemplate(
  value: unknown,
  priorSteps: ReadonlySet<string>,
  step: PortableChainStepDefinition,
  label: string,
): void {
  if (isSourceReference(value)) {
    validatePath(value.path, label)
    const keys = Object.keys(value)
    if (value.$from === 'workflow' && keys.some((key) => key !== '$from' && key !== 'path')) {
      throw new ChainDefinitionError(`${label} workflow reference has unknown fields`)
    }
    if (value.$from === 'step') {
      if (!priorSteps.has(value.stepId)) {
        throw new ChainDefinitionError(`${label} references a step that has not run yet`)
      }
      if (keys.some((key) => key !== '$from' && key !== 'stepId' && key !== 'path')) {
        throw new ChainDefinitionError(`${label} step reference has unknown fields`)
      }
    }
    if (value.$from === 'approval') {
      assertIdentifier(value.approvalKey, `${label} approval key`)
      if (value.approvalKey !== step.requiresApproval) {
        throw new ChainDefinitionError(`${label} approval reference must match requiresApproval`)
      }
      if (keys.some((key) => key !== '$from' && key !== 'approvalKey' && key !== 'path')) {
        throw new ChainDefinitionError(`${label} approval reference has unknown fields`)
      }
    }
    return
  }
  if (isPlainObject(value) && '$from' in value) {
    throw new ChainDefinitionError(`${label} has an invalid source reference`)
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => validateTemplate(entry, priorSteps, step, `${label}.${index}`))
    return
  }
  if (isPlainObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      validateTemplate(entry, priorSteps, step, `${label}.${key}`)
    }
    return
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value)) return
  throw new ChainDefinitionError(`${label} must be JSON-safe chain data`)
}

function validateDefinition(definition: PortableChainDefinition): void {
  if (definition.schemaVersion !== CHAIN_DEFINITION_SCHEMA_VERSION) {
    throw new ChainDefinitionError('unsupported chain definition schema version')
  }
  assertIdentifier(definition.chainId, 'chainId')
  assertIdentifier(definition.version, 'chain version')
  if (!Array.isArray(definition.steps) || definition.steps.length === 0 || definition.steps.length > 100) {
    throw new ChainDefinitionError('chain must declare between 1 and 100 steps')
  }
  const stepIds = new Set<string>()
  const approvalGates = new Map<string, number>()
  const approvalConsumers = new Map<string, number>()
  for (const [index, step] of definition.steps.entries()) {
    assertIdentifier(step.stepId, `steps.${index}.stepId`)
    if (stepIds.has(step.stepId)) throw new ChainDefinitionError(`duplicate stepId: ${step.stepId}`)
    const agentId = agentIdSchema.safeParse(step.agentId)
    const skillId = agentSkillIdSchema.safeParse(step.skillId)
    if (!agentId.success || !skillId.success || !step.skillId.startsWith(`${step.agentId}/`)) {
      throw new ChainDefinitionError(`invalid Agent/Skill ownership at step ${step.stepId}`)
    }
    if (!isPlainObject(step.input)) throw new ChainDefinitionError(`step ${step.stepId} input must be an object`)
    validateTemplate(step.input, stepIds, step, `steps.${index}.input`)
    if (step.waitForApproval !== undefined) {
      assertIdentifier(step.waitForApproval, `step ${step.stepId} waitForApproval`)
      if (approvalGates.has(step.waitForApproval)) {
        throw new ChainDefinitionError(`duplicate approval gate: ${step.waitForApproval}`)
      }
      approvalGates.set(step.waitForApproval, index)
    }
    if (step.requiresApproval !== undefined) {
      assertIdentifier(step.requiresApproval, `step ${step.stepId} requiresApproval`)
      if (approvalConsumers.has(step.requiresApproval)) {
        throw new ChainDefinitionError(`duplicate approval consumer: ${step.requiresApproval}`)
      }
      approvalConsumers.set(step.requiresApproval, index)
    }
    if (step.expected !== undefined) {
      if (!['completed', 'needs_review', 'stopped', 'failed'].includes(step.expected.status)) {
        throw new ChainDefinitionError(`step ${step.stepId} expected status is invalid`)
      }
      if (!isPlainObject(step.expected.data)) {
        throw new ChainDefinitionError(`step ${step.stepId} expected data must be an object`)
      }
      if (!agentSkillInputSchema.shape.data.safeParse(step.expected.data).success) {
        throw new ChainDefinitionError(`step ${step.stepId} expected data must be safe provider-neutral JSON`)
      }
    }
    stepIds.add(step.stepId)
  }
  for (const [approvalKey, consumerIndex] of approvalConsumers) {
    const gateIndex = approvalGates.get(approvalKey)
    if (gateIndex === undefined || gateIndex >= consumerIndex) {
      throw new ChainDefinitionError(`approval ${approvalKey} must have an earlier wait gate`)
    }
  }
  for (const [approvalKey, gateIndex] of approvalGates) {
    const consumerIndex = approvalConsumers.get(approvalKey)
    if (consumerIndex === undefined || consumerIndex <= gateIndex) {
      throw new ChainDefinitionError(`approval gate ${approvalKey} must protect a later step`)
    }
  }
}

function valueAtPath(value: unknown, path: readonly string[] | undefined, label: string): unknown {
  let current = value
  for (const segment of path ?? []) {
    if (!isPlainObject(current) && !Array.isArray(current)) {
      throw new ChainDefinitionError(`${label} cannot read ${segment} from a non-container value`)
    }
    if (!(segment in current)) throw new ChainDefinitionError(`${label} source path is missing: ${segment}`)
    current = current[segment as keyof typeof current]
  }
  return structuredClone(current)
}

function resolveTemplate(
  value: ChainTemplateValue,
  workflowInput: Record<string, unknown>,
  recordsById: ReadonlyMap<string, ChainStepRecord>,
  approvals: Readonly<Record<string, Record<string, unknown>>>,
  label: string,
): unknown {
  if (isSourceReference(value)) {
    if (value.$from === 'workflow') return valueAtPath(workflowInput, value.path, label)
    if (value.$from === 'approval') {
      const approval = approvals[value.approvalKey]
      if (!approval) throw new ChainDefinitionError(`${label} approval is unavailable`)
      return valueAtPath(approval, value.path, label)
    }
    const record = recordsById.get(value.stepId)
    if (!record) throw new ChainDefinitionError(`${label} step output is unavailable`)
    return valueAtPath(record, value.path, label)
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      resolveTemplate(entry, workflowInput, recordsById, approvals, `${label}.${index}`))
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      resolveTemplate(entry as ChainTemplateValue, workflowInput, recordsById, approvals, `${label}.${key}`),
    ]))
  }
  return value
}

function deterministicUuid(value: unknown): string {
  const hex = computeAgentCanonicalFingerprint(value)
  const variant = '89ab'.charAt(Number.parseInt(hex.charAt(16), 16) % 4)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function stepContext(
  request: PortableChainRunRequest,
  step: PortableChainStepDefinition,
  index: number,
  previous: ChainStepRecord | undefined,
): AgentRunContext {
  const skillRunId = deterministicUuid({
    namespace: 'agent-chain-skill-run/1',
    workflowRunId: request.workflowRunId,
    chainId: request.definition.chainId,
    chainVersion: request.definition.version,
    stepId: step.stepId,
  })
  return agentRunContextSchema.parse({
    ...request.context,
    agentId: step.agentId,
    agentRunId: request.workflowRunId,
    skillRunId,
    idempotencyKey: `chain:${computeAgentCanonicalFingerprint({
      workflowRunId: request.workflowRunId,
      stepId: step.stepId,
    })}`,
    ...(index > 0 && previous ? {
      parentSkillRunId: deterministicUuid({
        namespace: 'agent-chain-skill-run/1',
        workflowRunId: request.workflowRunId,
        chainId: request.definition.chainId,
        chainVersion: request.definition.version,
        stepId: previous.stepId,
      }),
    } : {}),
  })
}

function accumulatedEvidence(request: PortableChainRunRequest, records: readonly ChainStepRecord[]): AgentEvidenceRef[] {
  const refs = new Map<string, AgentEvidenceRef>()
  for (const ref of request.evidenceRefs ?? []) refs.set(ref.id, ref)
  for (const record of records) {
    for (const ref of record.result.evidenceRefs) refs.set(ref.id, ref)
  }
  return [...refs.values()].sort((left, right) => left.id.localeCompare(right.id))
}

function escapePointer(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1')
}

function compareJson(expected: unknown, actual: unknown, path: string, differences: ChainDifference[]): void {
  if (expected === undefined) {
    if (actual !== undefined) differences.push({ path, kind: 'unexpected_actual', actual })
    return
  }
  if (actual === undefined) {
    differences.push({ path, kind: 'missing_actual', expected })
    return
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const length = Math.max(expected.length, actual.length)
    for (let index = 0; index < length; index += 1) {
      compareJson(expected[index], actual[index], `${path}/${index}`, differences)
    }
    return
  }
  if (isPlainObject(expected) && isPlainObject(actual)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()
    for (const key of keys) {
      compareJson(expected[key], actual[key], `${path}/${escapePointer(key)}`, differences)
    }
    return
  }
  if (agentStableStringify(expected) !== agentStableStringify(actual)) {
    differences.push({ path, kind: 'value_mismatch', expected, actual })
  }
}

function buildDifferences(definition: PortableChainDefinition, record: PortableChainRunRecord): ChainDifference[] {
  const differences: ChainDifference[] = []
  const recordsById = new Map(record.steps.map((step) => [step.stepId, step]))
  for (const step of definition.steps) {
    if (!step.expected) continue
    const actual = recordsById.get(step.stepId)
    compareJson(step.expected.status, actual?.result.status, `/steps/${escapePointer(step.stepId)}/result/status`, differences)
    compareJson(step.expected.data, actual?.result.data, `/steps/${escapePointer(step.stepId)}/result/data`, differences)
  }
  if (definition.expectedFinalStatus !== undefined) {
    compareJson(definition.expectedFinalStatus, record.status, '/status', differences)
  }
  return differences.sort((left, right) => left.path.localeCompare(right.path))
}

function requestFingerprint(request: PortableChainRunRequest): string {
  return computeAgentCanonicalFingerprint({
    workflowRunId: request.workflowRunId,
    context: request.context,
    input: request.input,
    evidenceRefs: [...(request.evidenceRefs ?? [])].sort((left, right) => left.id.localeCompare(right.id)),
  })
}

function initialRecord(request: PortableChainRunRequest): PortableChainRunRecord {
  return {
    schemaVersion: CHAIN_RUN_SCHEMA_VERSION,
    chainId: request.definition.chainId,
    chainVersion: request.definition.version,
    definitionFingerprint: computeAgentCanonicalFingerprint(request.definition),
    workflowRunId: request.workflowRunId,
    requestFingerprint: requestFingerprint(request),
    status: 'running',
    steps: [],
    differences: [],
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function atomicWriteJson(path: string, value: unknown): Promise<void> {
  const temporaryPath = `${path}.tmp-${randomUUID()}`
  try {
    await writeFile(temporaryPath, `${agentStableStringify(value)}\n`, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, path)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

function differenceDocument(record: PortableChainRunRecord): DifferenceDocument {
  return {
    schemaVersion: CHAIN_DIFFERENCES_SCHEMA_VERSION,
    chainId: record.chainId,
    workflowRunId: record.workflowRunId,
    differences: record.differences,
  }
}

async function persistRecord(outputRoot: string, definition: PortableChainDefinition, record: PortableChainRunRecord) {
  record.differences = buildDifferences(definition, record)
  await atomicWriteJson(join(outputRoot, 'run.json'), record)
  await atomicWriteJson(join(outputRoot, 'differences.json'), differenceDocument(record))
}

function parseStoredRecord(
  value: unknown,
  expected: PortableChainRunRecord,
  definition: PortableChainDefinition,
  tenantId: string,
): PortableChainRunRecord {
  if (!isPlainObject(value)
    || value.schemaVersion !== CHAIN_RUN_SCHEMA_VERSION
    || value.definitionFingerprint !== expected.definitionFingerprint
    || value.requestFingerprint !== expected.requestFingerprint
    || value.workflowRunId !== expected.workflowRunId
    || !Array.isArray(value.steps)
    || value.steps.length > definition.steps.length
    || !['running', 'waiting_approval', 'waiting_review', 'stopped', 'failed', 'completed'].includes(
      String(value.status),
    )) {
    throw new ChainRunConflictError('stored chain run does not match the requested definition and input')
  }
  const record = value as unknown as PortableChainRunRecord
  for (const [index, stepRecord] of record.steps.entries()) {
    const declared = definition.steps[index]
    if (!declared
      || stepRecord.stepId !== declared.stepId
      || stepRecord.agentId !== declared.agentId
      || stepRecord.skillId !== declared.skillId
      || typeof stepRecord.moduleVersion !== 'string'
      || stepRecord.moduleVersion.length === 0
      || !agentSha256Schema.safeParse(stepRecord.inputFingerprint).success
      || !preparedAgentExecutionSchema.safeParse({
        tenantId,
        result: stepRecord.result,
        artifacts: stepRecord.artifacts,
        domainMutations: stepRecord.domainMutations,
        evidenceProjections: stepRecord.evidenceProjections,
      }).success) {
      throw new ChainRunConflictError('stored chain run contains an invalid step record')
    }
  }
  const terminalKind = record.terminal?.kind
  const expectedTerminalKind = record.status === 'running' ? undefined : record.status
  if (expectedTerminalKind !== undefined
    && terminalKind !== expectedTerminalKind
    && !(record.status === 'waiting_review' && terminalKind === 'waiting_review')
    && !(record.status === 'waiting_approval' && terminalKind === 'waiting_approval')) {
    throw new ChainRunConflictError('stored chain run terminal does not match its status')
  }
  return record
}

function terminalResult(
  record: PortableChainRunRecord,
  replayed: boolean,
  outputRoot: string,
): PortableChainRunResult {
  return {
    record,
    replayed,
    recordPath: join(outputRoot, 'run.json'),
    differencesPath: join(outputRoot, 'differences.json'),
  }
}

function moduleError(error: unknown) {
  const code = isPlainObject(error) && typeof error.code === 'string'
    ? error.code.slice(0, 64)
    : 'module_execution_failed'
  const rawMessage = error instanceof Error ? error.message : 'injected module execution failed'
  return { code, message: sanitizeAgentErrorMessage(rawMessage).slice(0, 2_000), retryable: false }
}

export class PortableChainOrchestrator {
  static async run(request: PortableChainRunRequest): Promise<PortableChainRunResult> {
    validateDefinition(request.definition)
    agentRunContextSchema.pick({
      tenantId: true,
      actorId: true,
      productProfileVersion: true,
      productProfileFingerprint: true,
      asOf: true,
    }).parse(request.context)
    agentSkillInputSchema.shape.data.parse(request.input)
    for (const approval of Object.values(request.approvals ?? {})) {
      agentSkillInputSchema.shape.data.parse(approval)
    }
    await mkdir(dirname(request.outputRoot), { recursive: true })
    if (await pathExists(request.outputRoot)) {
      const metadata = await lstat(request.outputRoot)
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
        throw new ChainRunConflictError('chain output root must be an owned directory')
      }
    } else {
      await mkdir(request.outputRoot)
    }

    let lock
    try {
      lock = await open(join(request.outputRoot, '.advance.lock'), 'wx')
    } catch {
      throw new ChainRunLockedError()
    }
    try {
      const desired = initialRecord(request)
      const recordPath = join(request.outputRoot, 'run.json')
      let record: PortableChainRunRecord
      let replayed = false
      if (await pathExists(recordPath)) {
        try {
          record = parseStoredRecord(
            JSON.parse(await readFile(recordPath, 'utf8')) as unknown,
            desired,
            request.definition,
            request.context.tenantId,
          )
        } catch (error) {
          if (error instanceof ChainRunConflictError) throw error
          throw new ChainRunConflictError('stored chain run is unreadable')
        }
        replayed = true
      } else {
        record = desired
        await persistRecord(request.outputRoot, request.definition, record)
      }

      if (record.status === 'completed' || record.status === 'stopped' || record.status === 'failed'
        || record.status === 'waiting_review') {
        return terminalResult(record, replayed, request.outputRoot)
      }
      if (record.status === 'waiting_approval') {
        const terminal = record.terminal
        if (terminal?.kind !== 'waiting_approval') {
          throw new ChainRunConflictError('waiting approval record has no approval terminal')
        }
        if (!request.approvals?.[terminal.approvalKey]) {
          return terminalResult(record, replayed, request.outputRoot)
        }
        record.status = 'running'
        delete record.terminal
      }

      const recordsById = new Map(record.steps.map((step) => [step.stepId, step]))
      for (let index = record.steps.length; index < request.definition.steps.length; index += 1) {
        const step = request.definition.steps[index]!
        if (step.requiresApproval && !request.approvals?.[step.requiresApproval]) {
          record.status = 'waiting_approval'
          delete record.currentStepId
          record.terminal = {
            kind: 'waiting_approval',
            stepId: request.definition.steps[index - 1]?.stepId ?? step.stepId,
            approvalKey: step.requiresApproval,
            reason: 'external human approval has not been provided',
          }
          await persistRecord(request.outputRoot, request.definition, record)
          return terminalResult(record, false, request.outputRoot)
        }

        record.status = 'running'
        record.currentStepId = step.stepId
        delete record.terminal
        await persistRecord(request.outputRoot, request.definition, record)

        let resolvedData: Record<string, unknown>
        let prepared
        let moduleVersion: string
        try {
          resolvedData = agentSkillInputSchema.shape.data.parse(
            resolveTemplate(step.input, request.input, recordsById, request.approvals ?? {}, `step ${step.stepId}`),
          )
          const context = stepContext(request, step, index, record.steps[index - 1])
          const input = agentSkillInputSchema.parse({
            context,
            data: resolvedData,
            evidenceRefs: accumulatedEvidence(request, record.steps),
          })
          const module = request.moduleRegistry.resolve(step.agentId, step.skillId)
          moduleVersion = module.moduleVersion
          const output = await module.prepare(
            structuredClone(context),
            structuredClone(input),
            request.ports,
            Object.freeze({ agentId: step.agentId, skillId: step.skillId }),
          )
          prepared = parsePreparedAgentExecutionForScope(output, {
            tenantId: request.context.tenantId,
            skillId: step.skillId,
          })
        } catch (error) {
          record.status = 'failed'
          delete record.currentStepId
          record.terminal = { kind: 'failed', stepId: step.stepId, error: moduleError(error) }
          await persistRecord(request.outputRoot, request.definition, record)
          return terminalResult(record, false, request.outputRoot)
        }

        const stepRecord: ChainStepRecord = {
          stepId: step.stepId,
          agentId: step.agentId,
          skillId: step.skillId,
          moduleVersion,
          inputFingerprint: computeAgentCanonicalFingerprint(resolvedData),
          result: prepared.result,
          artifacts: prepared.artifacts,
          domainMutations: prepared.domainMutations,
          evidenceProjections: prepared.evidenceProjections,
        }
        record.steps.push(stepRecord)
        recordsById.set(step.stepId, stepRecord)
        delete record.currentStepId

        if (prepared.result.status === 'stopped') {
          record.status = 'stopped'
          record.terminal = { kind: 'stopped', stepId: step.stepId, reason: prepared.result.data }
          await persistRecord(request.outputRoot, request.definition, record)
          return terminalResult(record, false, request.outputRoot)
        }
        if (prepared.result.status === 'failed') {
          record.status = 'failed'
          record.terminal = {
            kind: 'failed',
            stepId: step.stepId,
            error: prepared.result.error ?? {
              code: 'invalid_failed_result',
              message: 'failed Skill result did not include an error',
              retryable: false,
            },
          }
          await persistRecord(request.outputRoot, request.definition, record)
          return terminalResult(record, false, request.outputRoot)
        }
        if (prepared.result.status === 'needs_review') {
          record.status = 'waiting_review'
          record.terminal = { kind: 'waiting_review', stepId: step.stepId, reason: prepared.result.data }
          await persistRecord(request.outputRoot, request.definition, record)
          return terminalResult(record, false, request.outputRoot)
        }
        if (step.waitForApproval && !request.approvals?.[step.waitForApproval]) {
          record.status = 'waiting_approval'
          record.terminal = {
            kind: 'waiting_approval',
            stepId: step.stepId,
            approvalKey: step.waitForApproval,
            reason: 'external human approval has not been provided',
          }
          await persistRecord(request.outputRoot, request.definition, record)
          return terminalResult(record, false, request.outputRoot)
        }
        await persistRecord(request.outputRoot, request.definition, record)
      }

      record.status = 'completed'
      record.terminal = { kind: 'completed' }
      delete record.currentStepId
      await persistRecord(request.outputRoot, request.definition, record)
      return terminalResult(record, false, request.outputRoot)
    } finally {
      await lock.close()
      await rm(join(request.outputRoot, '.advance.lock'), { force: true })
    }
  }
}
