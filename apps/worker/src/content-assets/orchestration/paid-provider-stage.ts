import { createHash } from 'node:crypto'

import type {
  ContentAssetWorkflowCheckpoint,
  ContentAssetWorkflowCheckpointStep,
} from '@aivoya/contracts'
import {
  ContentAssetWorkflowStoreError,
  type ContentAssetWorkflowExecution,
  type ContentAssetWorkflowProviderIdentity,
  type ContentAssetWorkflowStore,
  type StartContentAssetWorkflowCheckpointInput,
  type StartContentAssetWorkflowCheckpointResult,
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
  findReusableProviderRequest(
    input: StoreInput<'findReusableProviderRequest'>,
  ): Promise<Readonly<{ jobId: string }> | undefined>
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
  /**
   * Loads the raw (pre-verification) output an equivalent provider request already produced in a
   * different workflow run, so it can be run back through persistOutput here. Only ever called for
   * a checkpoint the store has put into reuse mode (see isReuseInProgress) — never a shortcut for
   * the normal submit path.
   */
  loadReusableOutput(source: Readonly<{ jobId: string }>): Promise<Persisted | undefined>
}>): Promise<PaidProviderStageResult<Value>> {
  input.signal.throwIfAborted()
  const before = await readCheckpoint(input)
  if (before.status === 'SUCCEEDED') {
    assertCheckpointIdentity(input, before)
    return await succeededFromArtifact(input)
  }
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
  } catch (error) {
    throw checkpointWriteFailed(error)
  }
  if (started.disposition === 'SUCCEEDED') {
    assertCheckpointIdentity(input, started.checkpoint)
    return await succeededFromArtifact(input)
  }
  if (started.disposition !== 'STARTED') {
    const persisted = await input.loadPersisted()
    if (persisted !== undefined) return await completePersisted(input, started.checkpoint, persisted)
  }
  if (isReuseInProgress(started.checkpoint, input.requestKeyHash)) {
    const reused = await reuseProviderRequest(input, started.checkpoint)
    if (reused) return reused
    // store 明确说了有一个 SUCCEEDED 的持有者，这里却查不到，只能是它在这之后变了状态（竞态）。
    // 抛可重试信号让下一次尝试重新判定，而不是在这里自作主张去重复付费。
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS', true)
  }
  if (isSupersededClaim(started.checkpoint, input.requestKeyHash)) {
    const reused = await reuseProviderRequest(input, started.checkpoint)
    if (reused) return reused
    // 本行是对一个已失败的键持有者让位，store 从没承诺过有成果可读；查不到就是真的没人为这批
    // 输入成功过，照常自己提交，下面的正常路径接手。
  }
  if (started.disposition === 'WAITING_PROVIDER') {
    return await continueOperation(input, requiredOperationId(started.checkpoint))
  }
  if (started.disposition === 'RESUMED' || started.disposition === 'RESTARTED') {
    return await recoverRunningSubmission(input, started.checkpoint)
  }
  return await submitFresh(input, started.checkpoint)
}

function assertCheckpointIdentity<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
): void {
  const provider = input.providerIdentity
  // 真 key、reuse 哨兵、让位哨兵三者都是这一行的合法 key：后两者是 store 为了避开
  // (tenant, provider, requestKeyHash) 唯一索引而写的，不代表身份不符。
  const requestKeyHashMatches = checkpoint.providerRequestKeyHash === provider.providerRequestKeyHash
    || checkpoint.providerRequestKeyHash === deriveReuseRequestKeyHash(
      checkpoint.checkpointId,
      provider.providerRequestKeyHash,
    )
    || checkpoint.providerRequestKeyHash === deriveSupersededRequestKeyHash(
      checkpoint.checkpointId,
      provider.providerRequestKeyHash,
    )
  if (checkpoint.inputFingerprint !== input.inputFingerprint
    || checkpoint.providerId !== provider.providerId
    || checkpoint.modelId !== provider.modelId
    || checkpoint.modelVersion !== provider.modelVersion
    || checkpoint.profileVersion !== provider.profileVersion
    || checkpoint.templateVersion !== provider.templateVersion
    || checkpoint.promptFingerprint !== provider.promptFingerprint
    || !requestKeyHashMatches) {
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_CHECKPOINT_CONFLICT', false)
  }
}

function deriveReuseRequestKeyHash(checkpointId: string, realProviderRequestKeyHash: string): string {
  return createHash('sha256')
    .update(`content-asset-workflow-reuse/1:${checkpointId}:${realProviderRequestKeyHash}`, 'utf8')
    .digest('hex')
}

/**
 * 让位哨兵——与 reuse 哨兵含义相反的那一种，见 content-asset-workflow-store.ts 里同名函数的说明：
 * 真 key 被一个已终态失败的 checkpoint 占着，没有任何成果可复用，本行必须自己提交付费请求。
 * 两个 domain separator 必须保持与 store 端逐字一致。
 */
function deriveSupersededRequestKeyHash(checkpointId: string, realProviderRequestKeyHash: string): string {
  return createHash('sha256')
    .update(`content-asset-workflow-superseded/1:${checkpointId}:${realProviderRequestKeyHash}`, 'utf8')
    .digest('hex')
}

/**
 * The store writes a derived, checkpoint-row-scoped sentinel in place of the real request-key hash
 * when this checkpoint is reusing another workflow run's already-succeeded provider request instead
 * of submitting its own (see startCheckpoint in content-asset-workflow-store.ts — a plain null hash
 * cannot mark this, because a DB check constraint forbids writing providerId with a null hash). The
 * store has already validated everything else about the checkpoint's identity by the time it returns
 * successfully.
 *
 * 这里必须精确匹配 reuse 哨兵，不能只判"≠ 真 hash"：store 还会写另一种含义相反的哨兵
 * （deriveSupersededRequestKeyHash——真 key 被一个已终态失败的 checkpoint 占着，没有成果可复用，
 * 本行要自己去付费提交）。两种哨兵都 ≠ 真 hash，旧的宽松判据会把"让位"误读成"去读别人的成果"，
 * 于是 reuseProviderRequest 找不到来源、抛可重试错误、一路重试到耗尽——任务照样死。
 */
function isReuseInProgress(checkpoint: ContentAssetWorkflowCheckpoint, requestKeyHash: string): boolean {
  return checkpoint.providerId !== null
    && checkpoint.providerRequestKeyHash === deriveReuseRequestKeyHash(checkpoint.checkpointId, requestKeyHash)
}

/**
 * 真 key 被一个已终态失败（含用户取消）的 checkpoint 永久占着，本行写了让位哨兵。
 * store 只知道"那个持有者没成果"，不知道**别的**任务有没有为同一批输入成功过——那是按内容查的事。
 * 所以这里仍然要试一次复用查找：找到就读别人的成果，找不到才自己付费提交。
 * 少了这一步，用户只要取消过一次，那批输入就永久退化成每次全额付费。
 */
function isSupersededClaim(checkpoint: ContentAssetWorkflowCheckpoint, requestKeyHash: string): boolean {
  return checkpoint.providerId !== null
    && checkpoint.providerRequestKeyHash === deriveSupersededRequestKeyHash(checkpoint.checkpointId, requestKeyHash)
}

async function reuseProviderRequest<Request, Persisted, Value>(
  input: Parameters<typeof runPaidProviderStage<Request, Persisted, Value>>[0],
  checkpoint: ContentAssetWorkflowCheckpoint,
): Promise<PaidProviderStageResult<Value> | undefined> {
  const providerId = checkpoint.providerId
  if (!providerId) throw new Error('CONTENT_ASSET_REUSABLE_PROVIDER_ID_MISSING')

  let source: Readonly<{ jobId: string }> | undefined
  try {
    // 按**内容**查（inputFingerprint），不是按"谁持有那个唯一 key"——见 store 端同名方法的说明。
    source = await input.persistence.findReusableProviderRequest({
      tenantId: input.execution.tenantId,
      providerId,
      inputFingerprint: input.inputFingerprint,
      step: input.step,
    })
  } catch {
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_REUSABLE_LOOKUP_FAILED', true)
  }
  // 没有任何一次为这批输入成功过。两个调用点对此的处置不同（reuse 哨兵视为竞态并重试，
  // 让位哨兵则回落到自己提交），所以这里只如实返回，不替它们决定。
  if (source === undefined) return undefined

  let raw: Persisted | undefined
  try {
    raw = await input.loadReusableOutput(source)
  } catch {
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_REUSABLE_OUTPUT_READ_FAILED', true)
  }
  if (raw === undefined) return failed('CONTENT_ASSET_REUSABLE_ARTIFACT_MISSING')

  try {
    // persistOutput re-runs the exact same schema validation, fingerprinting, and object-storage
    // write the normal submit path uses — the reused value is never trusted verbatim.
    const persisted = await input.persistOutput(raw)
    return await completePersisted(input, checkpoint, persisted)
  } catch (error) {
    if (error instanceof PaidProviderTerminalPersistError) {
      return await failPaidStage(input, checkpoint, error.code)
    }
    if (error instanceof ContentAssetPipelineExecutionError) throw error
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_REUSABLE_PERSIST_FAILED', true)
  }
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
  } catch (error) {
    throw checkpointWriteFailed(error)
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
  } catch (error) {
    throw checkpointWriteFailed(error)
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
  } catch (error) {
    throw checkpointWriteFailed(error)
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
  } catch (error) {
    throw checkpointWriteFailed(error)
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
  } catch (error) {
    throw checkpointWriteFailed(error)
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
  } catch (error) {
    throw checkpointWriteFailed(error)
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

/**
 * Classifies a checkpoint-write failure without discarding its cause. A ContentAssetWorkflowStoreError
 * carrying one of the three provider-request-collision codes is a known, meaningful outcome (not a
 * database malfunction) and is surfaced as-is with a deliberate retryability: CONFLICT means an
 * equivalent request already failed permanently elsewhere and retrying cannot help; IN_PROGRESS means
 * it is still resolving elsewhere (its owning background job can still produce another attempt) and a
 * retry may find it reusable; RECOVERY_REQUIRED means the equivalent request's holder is abandoned —
 * its owning background job has reached a terminal status, so nothing will ever resolve it on its own —
 * and while this run must not submit its own request on top of a possibly-already-submitted one, this
 * is not the standard "will never work" permanent conflict either: an operator retrying the holder's
 * background job (see JobRecoveryService.retry) resolves it safely, at which point a later run of this
 * same request becomes reusable or a clean conflict. The store's message names that holder job — logged
 * here, since the stable public code alone does not carry it — so whoever reads the worker log knows
 * exactly which job to retry. Anything else is genuinely opaque (a real persistence failure), so its
 * cause is logged — the worker log is where the next person should be able to find it, rather than
 * needing a database server log — and the public code stays the stable, generic
 * CONTENT_ASSET_CHECKPOINT_WRITE_FAILED that callers may already depend on.
 */
function checkpointWriteFailed(cause: unknown): ContentAssetPipelineExecutionError {
  if (cause instanceof ContentAssetWorkflowStoreError) {
    if (cause.code === 'CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS') {
      return new ContentAssetPipelineExecutionError(cause.code, true)
    }
    if (cause.code === 'CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT') {
      return new ContentAssetPipelineExecutionError(cause.code, false)
    }
    if (cause.code === 'CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED') {
      console.error('[content-asset-workflow] provider request recovery required:', describeCause(cause))
      return new ContentAssetPipelineExecutionError(cause.code, false)
    }
  }
  console.error('[content-asset-workflow] checkpoint write failed:', describeCause(cause))
  return new ContentAssetPipelineExecutionError('CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', true)
}

function describeCause(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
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
