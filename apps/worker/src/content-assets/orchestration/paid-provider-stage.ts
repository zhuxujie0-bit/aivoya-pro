import type {
  ContentAssetWorkflowCheckpoint,
  ContentAssetWorkflowCheckpointStep,
} from '@aivoya/contracts'
import type {
  ContentAssetWorkflowExecution,
  ContentAssetWorkflowProviderIdentity,
  ContentAssetWorkflowStore,
  StartContentAssetWorkflowCheckpointInput,
  StartContentAssetWorkflowCheckpointResult,
} from '@aivoya/database'

type StoreInput<Method extends keyof ContentAssetWorkflowStore> =
  ContentAssetWorkflowStore[Method] extends (...args: infer Args) => unknown ? Args[1] : never

export interface ContentAssetPaidStagePersistencePort {
  getCheckpoint(input: StoreInput<'getCheckpoint'>): Promise<ContentAssetWorkflowCheckpoint>
  startCheckpoint(input: StartContentAssetWorkflowCheckpointInput): Promise<StartContentAssetWorkflowCheckpointResult>
  recordProviderOperation(input: StoreInput<'recordProviderOperation'>): Promise<ContentAssetWorkflowCheckpoint>
  markSubmissionUnknown(input: StoreInput<'markSubmissionUnknown'>): Promise<ContentAssetWorkflowCheckpoint>
  recordRecoveredProviderOperation(input: StoreInput<'recordRecoveredProviderOperation'>): Promise<ContentAssetWorkflowCheckpoint>
  completeCheckpoint(input: StoreInput<'completeCheckpoint'>): Promise<ContentAssetWorkflowCheckpoint>
  failCheckpoint(input: StoreInput<'failCheckpoint'>): Promise<ContentAssetWorkflowCheckpoint>
}

export type PaidProviderSubmitResult<Output> =
  | Readonly<{ status: 'ACCEPTED'; operationId: string }>
  | Readonly<{ status: 'SUCCEEDED'; output: Output }>

export type PaidProviderRecoveryResult =
  | Readonly<{ status: 'FOUND'; operationId: string }>
  | Readonly<{ status: 'NOT_FOUND_SAFE_TO_SUBMIT' }>
  | Readonly<{ status: 'UNKNOWN' }>
  | Readonly<{ status: 'UNRECOVERABLE' }>

export type PaidProviderPollResult<Output> =
  | Readonly<{ status: 'PENDING' }>
  | Readonly<{ status: 'SUCCEEDED'; output: Output }>
  | Readonly<{ status: 'FAILED'; errorCode: string }>

export interface ContentAssetPaidProviderPort<Request, Persisted> {
  submit(input: Readonly<{
    request: Request
    requestKeyHash: string
    idempotencyKey: string
    signal: AbortSignal
  }>): Promise<PaidProviderSubmitResult<unknown>>
  recover(input: Readonly<{
    requestKeyHash: string
    idempotencyKey: string
    signal: AbortSignal
  }>): Promise<PaidProviderRecoveryResult>
  poll(input: Readonly<{
    operationId: string
    signal: AbortSignal
  }>): Promise<PaidProviderPollResult<unknown>>
  persist(input: Readonly<{
    output: unknown
    signal: AbortSignal
  }>): Promise<Persisted>
}

export type PaidProviderStageResult<Value> =
  | Readonly<{ status: 'SUCCEEDED'; value: Value }>
  | Readonly<{ status: 'FAILED'; errorCode: string; retryable: boolean }>

export class PaidProviderSubmissionUnknownError extends Error {
  constructor() {
    super('PROVIDER_SUBMISSION_UNKNOWN')
    this.name = 'PaidProviderSubmissionUnknownError'
  }
}

export class PaidProviderTerminalPersistError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'PaidProviderTerminalPersistError'
  }
}

export class ContentAssetPipelineExecutionError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code)
    this.name = 'ContentAssetPipelineExecutionError'
  }
}

export async function runPaidProviderStage<Request, Persisted, Value>(input: Readonly<{
  execution: ContentAssetWorkflowExecution
  step: ContentAssetWorkflowCheckpointStep
  inputFingerprint: string
  providerIdentity: ContentAssetWorkflowProviderIdentity
  requestKeyHash: string
  request: Request
  signal: AbortSignal
  persistence: ContentAssetPaidStagePersistencePort
  provider: ContentAssetPaidProviderPort<Request, Persisted>
  loadPersisted(): Promise<Readonly<{ value: Value; outputFingerprint: string }> | undefined>
  persistOutput(output: Persisted): Promise<Readonly<{ value: Value; outputFingerprint: string }>>
}>): Promise<PaidProviderStageResult<Value>> {
  input.signal.throwIfAborted()
  const before = await readCheckpoint(input)
  if (before.status === 'SUCCEEDED') return await succeededFromArtifact(input)
  if (before.status === 'FAILED') return failed(before.failureCode ?? 'PROVIDER_FAILED')
  if (before.status === 'SUBMISSION_UNKNOWN') {
    return await recoverUnknownSubmission(input, before)
  }

  let started: StartContentAssetWorkflowCheckpointResult
  try {
    started = await input.persistence.startCheckpoint({
      ...input.execution,
      step: input.step,
      inputFingerprint: input.inputFingerprint,
      provider: input.providerIdentity,
    })
  } catch {
    throw checkpointWriteFailed()
  }
  if (started.disposition === 'SUCCEEDED') return await succeededFromArtifact(input)
  if (started.disposition !== 'STARTED') {
    const persisted = await input.loadPersisted()
    if (persisted !== undefined) return await completePersisted(input, started.checkpoint, persisted)
  }
  if (started.disposition === 'WAITING_PROVIDER') {
    return await continueOperation(input, requiredOperationId(started.checkpoint))
  }
  if (started.disposition === 'RESUMED' || started.disposition === 'RESTARTED') {
    return await recoverRunningSubmission(input, started.checkpoint)
  }
  return await submitFresh(input, started.checkpoint)
}

async function submitFresh<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
): Promise<PaidProviderStageResult<Value>> {
  let submitted: PaidProviderSubmitResult<unknown>
  try {
    submitted = await input.provider.submit({
      request: input.request,
      requestKeyHash: input.requestKeyHash,
      idempotencyKey: input.requestKeyHash,
      signal: input.signal,
    })
  } catch (error) {
    if (error instanceof PaidProviderSubmissionUnknownError) {
      return await markSubmissionUnknown(input, checkpoint)
    }
    return await failPaidStage(input, checkpoint, safeProviderCode(error))
  }
  if (submitted.status === 'SUCCEEDED') {
    return await persistSynchronousResult(input, checkpoint, submitted.output)
  }
  let waiting: ContentAssetWorkflowCheckpoint
  try {
    waiting = await input.persistence.recordProviderOperation({
      ...input.execution,
      step: input.step,
      expectedResourceVersion: checkpoint.resourceVersion,
      providerOperationId: submitted.operationId,
    })
  } catch {
    throw checkpointWriteFailed()
  }
  return await continueOperation(input, requiredOperationId(waiting))
}

async function recoverRunningSubmission<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
): Promise<PaidProviderStageResult<Value>> {
  const recovery = await safeRecover(input)
  if (recovery.status === 'UNKNOWN') return await markSubmissionUnknown(input, checkpoint)
  if (recovery.status === 'UNRECOVERABLE') return await markSubmissionUnknown(input, checkpoint)
  if (recovery.status === 'NOT_FOUND_SAFE_TO_SUBMIT') return await submitFresh(input, checkpoint)
  let waiting: ContentAssetWorkflowCheckpoint
  try {
    waiting = await input.persistence.recordProviderOperation({
      ...input.execution,
      step: input.step,
      expectedResourceVersion: checkpoint.resourceVersion,
      providerOperationId: recovery.operationId,
    })
  } catch {
    throw checkpointWriteFailed()
  }
  return await continueOperation(input, requiredOperationId(waiting))
}

async function recoverUnknownSubmission<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
): Promise<PaidProviderStageResult<Value>> {
  const recovery = await safeRecover(input)
  if (recovery.status === 'UNKNOWN') {
    throw new ContentAssetPipelineExecutionError('PROVIDER_RECOVERY_PENDING', true)
  }
  if (recovery.status === 'UNRECOVERABLE' || recovery.status === 'NOT_FOUND_SAFE_TO_SUBMIT') {
    return failed('PROVIDER_SUBMISSION_UNRECOVERABLE')
  }
  let waiting: ContentAssetWorkflowCheckpoint
  try {
    waiting = await input.persistence.recordRecoveredProviderOperation({
      ...input.execution,
      step: input.step,
      expectedResourceVersion: checkpoint.resourceVersion,
      providerOperationId: recovery.operationId,
    })
  } catch {
    throw checkpointWriteFailed()
  }
  return await continueOperation(input, requiredOperationId(waiting))
}

async function continueOperation<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  operationId: string,
): Promise<PaidProviderStageResult<Value>> {
  const stored = await input.loadPersisted()
  if (stored !== undefined) return await completePersisted(input, await currentCheckpoint(input), stored)
  let polled: PaidProviderPollResult<unknown>
  try {
    polled = await input.provider.poll({ operationId, signal: input.signal })
  } catch {
    throw new ContentAssetPipelineExecutionError('PROVIDER_POLL_UNAVAILABLE', true)
  }
  if (polled.status === 'PENDING') {
    throw new ContentAssetPipelineExecutionError('PROVIDER_OPERATION_PENDING', true)
  }
  const checkpoint = await readCheckpoint(input)
  if (polled.status === 'FAILED') return await failPaidStage(input, checkpoint, polled.errorCode)
  let providerOutput: Persisted
  try {
    providerOutput = await input.provider.persist({ output: polled.output, signal: input.signal })
  } catch (error) {
    if (error instanceof PaidProviderTerminalPersistError) {
      return await failPaidStage(input, checkpoint, error.code)
    }
    throw new ContentAssetPipelineExecutionError('PROVIDER_OUTPUT_PERSIST_FAILED', true)
  }
  const persisted = await input.persistOutput(providerOutput)
  return await completePersisted(input, checkpoint, persisted)
}

async function persistSynchronousResult<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
  output: unknown,
): Promise<PaidProviderStageResult<Value>> {
  try {
    const providerOutput = await input.provider.persist({ output, signal: input.signal })
    const persisted = await input.persistOutput(providerOutput)
    return await completePersisted(input, checkpoint, persisted)
  } catch (error) {
    if (error instanceof PaidProviderTerminalPersistError) {
      return await failPaidStage(input, checkpoint, error.code)
    }
    if (error instanceof ContentAssetPipelineExecutionError) throw error
    return await markSubmissionUnknown(input, checkpoint)
  }
}

async function completePersisted<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
  persisted: Readonly<{ value: Value; outputFingerprint: string }>,
): Promise<PaidProviderStageResult<Value>> {
  try {
    await input.persistence.completeCheckpoint({
      ...input.execution,
      step: input.step,
      expectedResourceVersion: checkpoint.resourceVersion,
      outputFingerprint: persisted.outputFingerprint,
    })
  } catch {
    throw checkpointWriteFailed()
  }
  return { status: 'SUCCEEDED', value: persisted.value }
}

async function succeededFromArtifact<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
): Promise<PaidProviderStageResult<Value>> {
  const value = await input.loadPersisted()
  if (value === undefined) return failed('CONTENT_ASSET_ARTIFACT_MISSING')
  return { status: 'SUCCEEDED', value: value.value }
}

async function markSubmissionUnknown<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
): Promise<PaidProviderStageResult<Value>> {
  let unknown: ContentAssetWorkflowCheckpoint
  try {
    unknown = await input.persistence.markSubmissionUnknown({
      ...input.execution,
      step: input.step,
      expectedResourceVersion: checkpoint.resourceVersion,
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
    })
  } catch {
    throw checkpointWriteFailed()
  }
  return await recoverUnknownSubmission(input, unknown)
}

async function failPaidStage<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
  errorCode: string,
): Promise<PaidProviderStageResult<Value>> {
  try {
    await input.persistence.failCheckpoint({
      ...input.execution,
      step: input.step,
      expectedResourceVersion: checkpoint.resourceVersion,
      failureCode: errorCode,
    })
  } catch {
    throw checkpointWriteFailed()
  }
  return failed(errorCode)
}

async function safeRecover<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
): Promise<PaidProviderRecoveryResult> {
  try {
    return await input.provider.recover({
      requestKeyHash: input.requestKeyHash,
      idempotencyKey: input.requestKeyHash,
      signal: input.signal,
    })
  } catch {
    return { status: 'UNKNOWN' }
  }
}

function failed(errorCode: string): PaidProviderStageResult<never> {
  return { status: 'FAILED', errorCode, retryable: false }
}

function requiredOperationId(checkpoint: ContentAssetWorkflowCheckpoint): string {
  if (!checkpoint.providerOperationId) throw new Error('CONTENT_ASSET_PROVIDER_OPERATION_MISSING')
  return checkpoint.providerOperationId
}

function checkpointWriteFailed(): ContentAssetPipelineExecutionError {
  return new ContentAssetPipelineExecutionError('CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', true)
}

function safeProviderCode(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  return /^[A-Z0-9_:-]{1,100}$/u.test(message) ? message : 'PROVIDER_FAILED'
}

async function currentCheckpoint<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
): Promise<ContentAssetWorkflowCheckpoint> {
  return await readCheckpoint(input)
}

async function readCheckpoint<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
): Promise<ContentAssetWorkflowCheckpoint> {
  try {
    return await input.persistence.getCheckpoint({
      tenantId: input.execution.tenantId,
      jobId: input.execution.jobId,
      step: input.step,
    })
  } catch (error) {
    if (error instanceof ContentAssetPipelineExecutionError) throw error
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_CHECKPOINT_READ_FAILED', true)
  }
}
