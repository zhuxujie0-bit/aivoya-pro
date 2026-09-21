import { createHash, randomUUID } from 'node:crypto'

import type { ContentAssetWorkflowCheckpoint } from '@aivoya/contracts'
import { describe, expect, test, vi } from 'vitest'

import {
  PaidProviderSubmissionUnknownError,
  PaidProviderTerminalPersistError,
  runPaidProviderStage,
  type ContentAssetPaidProviderPort,
  type ContentAssetPaidStagePersistencePort,
} from './paid-provider-stage.js'

const execution = {
  tenantId: randomUUID(),
  jobId: randomUUID(),
  jobGeneration: 0,
  attemptNumber: 1,
}
const requestKeyHash = '1'.repeat(64)
const inputFingerprint = '2'.repeat(64)
const outputFingerprint = '3'.repeat(64)
// The derived, checkpoint-row-scoped sentinel the real store writes in place of the real
// request-key hash when a checkpoint enters provider-request reuse mode (see
// content-asset-workflow-store.ts#deriveReuseRequestKeyHash). It must be computed exactly the way
// the store computes it — an arbitrary "just not requestKeyHash" value is no longer sufficient,
// because the stage now distinguishes this sentinel from the *superseded* one (whose meaning is the
// opposite: no reusable output exists, submit your own request), and a value matching neither is
// simply a normal claim.
function reuseSentinelFor(checkpointId: string): string {
  return createHash('sha256')
    .update(`content-asset-workflow-reuse/1:${checkpointId}:${requestKeyHash}`, 'utf8')
    .digest('hex')
}

function providerIdentity() {
  return {
    providerId: 'aivo',
    modelId: 'gpt-image-2',
    modelVersion: '2026-08-01',
    profileVersion: 'r9/1',
    templateVersion: null,
    promptFingerprint: '4'.repeat(64),
    providerRequestKeyHash: requestKeyHash,
  }
}

class MemoryPaidPersistence implements ContentAssetPaidStagePersistencePort {
  checkpoint = checkpoint('PENDING')
  failRecordOperationOnce = false
  failCompleteOnce = false
  failGetOnce = false
  // When set, startCheckpoint admits the checkpoint into reuse mode (mirroring the real store's
  // collision-detection in startCheckpoint) instead of a normal fresh claim, and
  // findReusableProviderRequest resolves to this job id.
  reuseSourceJobId: string | undefined
  findReusableProviderRequestCalls: Array<{ providerRequestKeyHash: string }> = []

  async getCheckpoint() {
    if (this.failGetOnce) {
      this.failGetOnce = false
      throw new Error('DATABASE_UNAVAILABLE')
    }
    return structuredClone(this.checkpoint)
  }

  async startCheckpoint() {
    if (this.checkpoint.status === 'SUCCEEDED') {
      return { disposition: 'SUCCEEDED' as const, checkpoint: structuredClone(this.checkpoint) }
    }
    if (this.checkpoint.status === 'WAITING_PROVIDER') {
      return { disposition: 'WAITING_PROVIDER' as const, checkpoint: structuredClone(this.checkpoint) }
    }
    if (this.checkpoint.status === 'SUBMISSION_UNKNOWN') throw new Error('CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED')
    const disposition = this.checkpoint.status === 'RUNNING' ? 'RESUMED' as const : 'STARTED' as const
    const next = checkpoint('RUNNING', { resourceVersion: this.checkpoint.resourceVersion + 1 })
    this.checkpoint = this.reuseSourceJobId === undefined
      ? next
      : { ...next, providerRequestKeyHash: reuseSentinelFor(next.checkpointId) }
    return { disposition, checkpoint: structuredClone(this.checkpoint) }
  }

  async findReusableProviderRequest(input: { providerRequestKeyHash: string }) {
    this.findReusableProviderRequestCalls.push({ providerRequestKeyHash: input.providerRequestKeyHash })
    return this.reuseSourceJobId === undefined ? undefined : { jobId: this.reuseSourceJobId }
  }

  async recordProviderOperation(input: { providerOperationId: string }) {
    if (this.failRecordOperationOnce) {
      this.failRecordOperationOnce = false
      throw new Error('CHECKPOINT_WRITE_UNAVAILABLE')
    }
    this.checkpoint = checkpoint('WAITING_PROVIDER', {
      resourceVersion: this.checkpoint.resourceVersion + 1,
      providerOperationId: input.providerOperationId,
    })
    return structuredClone(this.checkpoint)
  }

  async markSubmissionUnknown(input: { failureCode: string }) {
    this.checkpoint = checkpoint('SUBMISSION_UNKNOWN', {
      resourceVersion: this.checkpoint.resourceVersion + 1,
      failureCode: input.failureCode,
    })
    return structuredClone(this.checkpoint)
  }

  async recordRecoveredProviderOperation(input: { providerOperationId: string }) {
    this.checkpoint = checkpoint('WAITING_PROVIDER', {
      resourceVersion: this.checkpoint.resourceVersion + 1,
      providerOperationId: input.providerOperationId,
    })
    return structuredClone(this.checkpoint)
  }

  async completeCheckpoint() {
    if (this.failCompleteOnce) {
      this.failCompleteOnce = false
      throw new Error('CHECKPOINT_WRITE_UNAVAILABLE')
    }
    this.checkpoint = checkpoint('SUCCEEDED', {
      resourceVersion: this.checkpoint.resourceVersion + 1,
      outputFingerprint,
    })
    return structuredClone(this.checkpoint)
  }

  async failCheckpoint(input: { failureCode: string }) {
    this.checkpoint = checkpoint('FAILED', {
      resourceVersion: this.checkpoint.resourceVersion + 1,
      failureCode: input.failureCode,
    })
    return structuredClone(this.checkpoint)
  }

}

function asyncProvider(overrides: Partial<ContentAssetPaidProviderPort<string, string>> = {}) {
  return {
    submit: vi.fn(async () => ({ status: 'ACCEPTED' as const, operationId: 'provider-operation-1' })),
    recover: vi.fn(async () => ({ status: 'FOUND' as const, operationId: 'provider-operation-1' })),
    poll: vi.fn(async () => ({ status: 'SUCCEEDED' as const, output: 'provider-output' })),
    persist: vi.fn(async ({ output }: { output: string }) => `persisted:${output}`),
    ...overrides,
  } satisfies ContentAssetPaidProviderPort<string, string>
}

type LoadReusableOutput = (source: Readonly<{ jobId: string }>) => Promise<string | undefined>

function request(
  persistence: MemoryPaidPersistence,
  provider: ContentAssetPaidProviderPort<string, string>,
  persisted: { value?: string },
  reusable: { output?: string, loadReusableOutput?: LoadReusableOutput } = {},
) {
  return {
    execution,
    step: 'IMAGE_GENERATION' as const,
    inputFingerprint,
    providerIdentity: providerIdentity(),
    requestKeyHash,
    request: 'provider-request',
    signal: new AbortController().signal,
    persistence,
    provider,
    loadPersisted: async () => persisted.value === undefined
      ? undefined
      : { value: persisted.value, outputFingerprint },
    persistOutput: async (value: string) => {
      persisted.value = value
      return { value, outputFingerprint }
    },
    loadReusableOutput: reusable.loadReusableOutput
      ?? vi.fn(async () => reusable.output),
  }
}

describe('runPaidProviderStage', () => {
  test('classifies typed invalid provider output terminal and non-retryable', async () => {
    const persistence = new MemoryPaidPersistence()
    const provider = asyncProvider({
      persist: vi.fn(async () => {
        throw new PaidProviderTerminalPersistError('AIVO_INTERNAL_IMAGE_OUTPUT_INVALID')
      }),
    })

    await expect(runPaidProviderStage(request(persistence, provider, {})))
      .resolves.toEqual({
        status: 'FAILED',
        errorCode: 'AIVO_INTERNAL_IMAGE_OUTPUT_INVALID',
        retryable: false,
      })
    expect(persistence.checkpoint).toMatchObject({
      status: 'FAILED', failureCode: 'AIVO_INTERNAL_IMAGE_OUTPUT_INVALID',
    })
  })

  test('classifies checkpoint read failure retryable before any provider submission', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.failGetOnce = true
    const provider = asyncProvider()

    await expect(runPaidProviderStage(request(persistence, provider, {})))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_CHECKPOINT_READ_FAILED', retryable: true })
    expect(provider.submit).not.toHaveBeenCalled()
    expect(provider.recover).not.toHaveBeenCalled()
  })

  test('rejects a succeeded placeholder checkpoint before replaying its artifact for a real provider', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.checkpoint = checkpoint('SUCCEEDED', {
      providerId: 'local-placeholder-image',
      modelId: 'offline-placeholder-v1',
      modelVersion: 'offline',
      profileVersion: 'r10/1',
      promptFingerprint: '5'.repeat(64),
      providerRequestKeyHash: '6'.repeat(64),
    })
    const provider = asyncProvider()
    const persisted = { value: 'historical-placeholder-output' }
    const stage = request(persistence, provider, persisted)
    const loadPersisted = vi.fn(stage.loadPersisted)
    stage.loadPersisted = loadPersisted
    const before = structuredClone(persistence.checkpoint)

    await expect(runPaidProviderStage(stage))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_CHECKPOINT_CONFLICT', retryable: false })
    expect(loadPersisted).not.toHaveBeenCalled()
    expect(provider.submit).not.toHaveBeenCalled()
    expect(provider.recover).not.toHaveBeenCalled()
    expect(persistence.checkpoint).toEqual(before)
  })

  test('allows a succeeded checkpoint replay when the current provider is the same placeholder identity', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.checkpoint = checkpoint('SUCCEEDED', {
      providerId: 'local-placeholder-image',
      modelId: 'offline-placeholder-v1',
      modelVersion: 'offline',
      profileVersion: 'r10/1',
      promptFingerprint: '5'.repeat(64),
      providerRequestKeyHash: requestKeyHash,
    })
    const provider = asyncProvider()
    const persisted = { value: 'historical-placeholder-output' }
    const stage = request(persistence, provider, persisted)
    stage.providerIdentity = {
      ...stage.providerIdentity,
      providerId: 'local-placeholder-image',
      modelId: 'offline-placeholder-v1',
      modelVersion: 'offline',
      profileVersion: 'r10/1',
      promptFingerprint: '5'.repeat(64),
    }

    await expect(runPaidProviderStage(stage))
      .resolves.toEqual({ status: 'SUCCEEDED', value: persisted.value })
    expect(provider.submit).not.toHaveBeenCalled()
  })

  test('validates a succeeded checkpoint returned by startCheckpoint before replaying its artifact', async () => {
    const persistence = new MemoryPaidPersistence()
    const startedCheckpoint = checkpoint('SUCCEEDED', {
      providerId: 'local-placeholder-image',
      modelId: 'offline-placeholder-v1',
      modelVersion: 'offline',
      profileVersion: 'r10/1',
      promptFingerprint: '5'.repeat(64),
      providerRequestKeyHash: '6'.repeat(64),
    })
    vi.spyOn(persistence, 'startCheckpoint').mockResolvedValue({
      disposition: 'SUCCEEDED', checkpoint: startedCheckpoint,
    })
    const provider = asyncProvider()
    const persisted = { value: 'historical-placeholder-output' }
    const stage = request(persistence, provider, persisted)
    const loadPersisted = vi.fn(stage.loadPersisted)
    stage.loadPersisted = loadPersisted

    await expect(runPaidProviderStage(stage))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_CHECKPOINT_CONFLICT', retryable: false })
    expect(loadPersisted).not.toHaveBeenCalled()
    expect(provider.submit).not.toHaveBeenCalled()
  })

  test('recovers by request identity after submit succeeds but operation-id CAS fails', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.failRecordOperationOnce = true
    const provider = asyncProvider()
    const persisted: { value?: string } = {}

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', retryable: true })
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(persistence.checkpoint.status).toBe('RUNNING')

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .resolves.toEqual({ status: 'SUCCEEDED', value: 'persisted:provider-output' })
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(provider.recover).toHaveBeenCalledOnce()
  })

  test('completes from the persisted artifact after a crash before checkpoint completion', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.failCompleteOnce = true
    const provider = asyncProvider()
    const persisted: { value?: string } = {}

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', retryable: true })
    expect(persisted.value).toBe('persisted:provider-output')

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .resolves.toEqual({ status: 'SUCCEEDED', value: 'persisted:provider-output' })
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(provider.poll).toHaveBeenCalledOnce()
  })

  test('recovers SUBMISSION_UNKNOWN by identity and never directly re-submits', async () => {
    const persistence = new MemoryPaidPersistence()
    const recover = vi.fn()
      .mockResolvedValueOnce({ status: 'UNKNOWN' as const })
      .mockResolvedValue({ status: 'FOUND' as const, operationId: 'provider-operation-1' })
    const provider = asyncProvider({
      submit: vi.fn(async () => { throw new PaidProviderSubmissionUnknownError() }),
      recover,
    })
    const persisted: { value?: string } = {}

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .rejects.toMatchObject({ code: 'PROVIDER_RECOVERY_PENDING', retryable: true })
    expect(persistence.checkpoint.status).toBe('SUBMISSION_UNKNOWN')

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .resolves.toEqual({ status: 'SUCCEEDED', value: 'persisted:provider-output' })
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(provider.recover).toHaveBeenCalledTimes(2)
  })

  test('leaves an unrecoverable synchronous response uncertainty terminal without another model call', async () => {
    const persistence = new MemoryPaidPersistence()
    const provider = asyncProvider({
      submit: vi.fn(async () => { throw new PaidProviderSubmissionUnknownError() }),
      recover: vi.fn(async () => ({ status: 'UNRECOVERABLE' as const })),
    })
    const persisted: { value?: string } = {}

    await runPaidProviderStage(request(persistence, provider, persisted))
    const replay = await runPaidProviderStage(request(persistence, provider, persisted))

    expect(replay).toEqual({
      status: 'FAILED',
      errorCode: 'PROVIDER_SUBMISSION_UNRECOVERABLE',
      retryable: false,
    })
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(provider.poll).not.toHaveBeenCalled()
    expect(persistence.checkpoint.status).toBe('SUBMISSION_UNKNOWN')
  })

  test('让位哨兵表示"没有成果可复用"，本阶段必须照常自己提交，而不是当成复用', async () => {
    // 真 key 被另一条 run 里一个**已终态失败**的 checkpoint 占着。那一行既没有可复用的产物、
    // 也没有在飞的请求，而它的 key 按数据库触发器规定不可更改，于是 store 给本行写一个
    // 让位哨兵来避开唯一索引（见 content-asset-workflow-store.ts#deriveSupersededRequestKeyHash）。
    // 它和 reuse 哨兵一样都 ≠ 真 key，所以早先那套"≠ 真 key 即复用"的判据会把它误读成复用，
    // 结果是找不到可复用来源 → 抛可重试错误 → 一路重试到耗尽，任务照样死。
    // 真实后果：用户第一次生成失败后，同一批图再也生成不出任何东西。
    const persistence = new MemoryPaidPersistence()
    persistence.reuseSourceJobId = undefined
    const provider = asyncProvider()
    const persisted: { value?: string } = {}
    const loadReusableOutput = vi.fn(async () => 'must-not-be-read')
    const originalStart = persistence.startCheckpoint.bind(persistence)
    persistence.startCheckpoint = async () => {
      const result = await originalStart()
      return {
        ...result,
        checkpoint: {
          ...result.checkpoint,
          providerRequestKeyHash: createHash('sha256')
            .update(
              `content-asset-workflow-superseded/1:${result.checkpoint.checkpointId}:${requestKeyHash}`,
              'utf8',
            )
            .digest('hex'),
        },
      }
    }

    await expect(runPaidProviderStage(request(persistence, provider, persisted, { loadReusableOutput })))
      .resolves.toEqual({ status: 'SUCCEEDED', value: 'persisted:provider-output' })

    // 照常走完整的付费提交路径，而不是去读别人的成果。
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(loadReusableOutput).not.toHaveBeenCalled()
    expect(persistence.findReusableProviderRequestCalls).toEqual([])
    expect(persistence.checkpoint.status).toBe('SUCCEEDED')
  })

  test('reuses another run\'s verified output instead of submitting when the store detects a collision', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.reuseSourceJobId = 'other-workflow-run'
    const provider = asyncProvider()
    const persisted: { value?: string } = {}
    const loadReusableOutput = vi.fn(async () => 'other-run-raw-output')

    await expect(runPaidProviderStage(request(persistence, provider, persisted, { loadReusableOutput })))
      .resolves.toEqual({ status: 'SUCCEEDED', value: 'other-run-raw-output' })

    // The whole point: no provider call happens at all — the request is never re-submitted or re-billed.
    expect(provider.submit).not.toHaveBeenCalled()
    expect(provider.recover).not.toHaveBeenCalled()
    expect(provider.poll).not.toHaveBeenCalled()
    expect(provider.persist).not.toHaveBeenCalled()
    // The lookup that discovers which run to reuse from is keyed by the real request-key hash this
    // stage computed, not by whatever sentinel the store happened to persist.
    expect(persistence.findReusableProviderRequestCalls).toEqual([{ providerRequestKeyHash: requestKeyHash }])
    expect(loadReusableOutput).toHaveBeenCalledWith({ jobId: 'other-workflow-run' })
    // The reused raw value still goes through persistOutput (the same schema/fingerprint validation
    // and object-storage write the normal submit path uses) rather than being trusted verbatim.
    expect(persisted.value).toBe('other-run-raw-output')
    expect(persistence.checkpoint.status).toBe('SUCCEEDED')
  })

  test('treats a reuse-mode collision with no resolvable source as retryable, not a shortcut', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.reuseSourceJobId = undefined // admitted into reuse mode, but the source has since
    // gone from SUCCEEDED to something else (or was never found) by the time it is looked up.
    const provider = asyncProvider()
    const persisted: { value?: string } = {}
    // Force the checkpoint's startCheckpoint response into reuse-mode shape directly, since this
    // fake normally only fabricates reuse mode when reuseSourceJobId is set.
    const originalStart = persistence.startCheckpoint.bind(persistence)
    persistence.startCheckpoint = async () => {
      const result = await originalStart()
      return {
        ...result,
        checkpoint: {
          ...result.checkpoint,
          providerRequestKeyHash: reuseSentinelFor(result.checkpoint.checkpointId),
        },
      }
    }

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS', retryable: true })
    expect(provider.submit).not.toHaveBeenCalled()
    expect(provider.persist).not.toHaveBeenCalled()
  })

  test('fails the stage without submitting when the reusable source never produced its artifact', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.reuseSourceJobId = 'other-workflow-run'
    const provider = asyncProvider()
    const persisted: { value?: string } = {}
    const loadReusableOutput = vi.fn(async () => undefined)

    await expect(runPaidProviderStage(request(persistence, provider, persisted, { loadReusableOutput })))
      .resolves.toEqual({ status: 'FAILED', errorCode: 'CONTENT_ASSET_REUSABLE_ARTIFACT_MISSING', retryable: false })
    expect(provider.submit).not.toHaveBeenCalled()
  })

  test('completes a synchronous model stage from its artifact before attempting recovery', async () => {
    const persistence = new MemoryPaidPersistence()
    persistence.checkpoint = checkpoint('RUNNING')
    const provider = asyncProvider({
      recover: vi.fn(async () => ({ status: 'UNKNOWN' as const })),
    })
    const persisted = { value: 'persisted:synchronous-output' }

    await expect(runPaidProviderStage(request(persistence, provider, persisted)))
      .resolves.toEqual({ status: 'SUCCEEDED', value: persisted.value })
    expect(provider.recover).not.toHaveBeenCalled()
    expect(provider.submit).not.toHaveBeenCalled()
  })
})

function checkpoint(
  status: ContentAssetWorkflowCheckpoint['status'],
  overrides: Partial<ContentAssetWorkflowCheckpoint> = {},
): ContentAssetWorkflowCheckpoint {
  const provider = status === 'PENDING' ? null : providerIdentity()
  const terminal = status === 'SUCCEEDED' || status === 'FAILED' || status === 'SUBMISSION_UNKNOWN'
  return {
    checkpointId: randomUUID(),
    jobId: execution.jobId,
    step: 'IMAGE_GENERATION',
    status,
    jobGeneration: execution.jobGeneration,
    attemptNumber: execution.attemptNumber,
    resourceVersion: 0,
    inputFingerprint: status === 'PENDING' ? null : inputFingerprint,
    outputFingerprint: status === 'SUCCEEDED' ? outputFingerprint : null,
    providerId: provider?.providerId ?? null,
    modelId: provider?.modelId ?? null,
    modelVersion: provider?.modelVersion ?? null,
    profileVersion: provider?.profileVersion ?? null,
    templateVersion: null,
    promptFingerprint: provider?.promptFingerprint ?? null,
    providerRequestKeyHash: provider?.providerRequestKeyHash ?? null,
    providerOperationId: status === 'WAITING_PROVIDER' ? 'provider-operation-1' : null,
    failureCode: status === 'FAILED' || status === 'SUBMISSION_UNKNOWN'
      ? 'PROVIDER_SUBMISSION_UNKNOWN'
      : null,
    startedAt: status === 'PENDING' ? null : '2026-08-24T00:00:00.000Z',
    finishedAt: terminal ? '2026-08-24T00:00:01.000Z' : null,
    updatedAt: '2026-08-24T00:00:01.000Z',
    ...overrides,
  }
}
