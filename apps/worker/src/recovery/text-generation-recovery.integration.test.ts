import { createHash, randomUUID } from 'node:crypto'

import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import type { JobEnvelope } from '@aivoya/contracts'
import {
  AssetStore,
  AuditService,
  CONTENT_GENERATION_ENTITLEMENT_KEY,
  CONTENT_GENERATION_QUOTA_AMOUNT,
  createDatabaseClient,
  EventStore,
  GenerationStore,
  JobStore,
  OutboxStore,
  QuotaService,
  contentGenerationPeriodKey,
  jobQuotaOperationKeys,
  type DatabaseClient,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { LlmProviderError, type LlmProvider } from '@aivoya/provider-sdk'
import { Worker, type Job } from 'bullmq'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inject } from 'vitest'

import {
  GENERATION_PROMPT_TEMPLATE_KEY,
  GENERATION_PROMPT_TEMPLATE_VERSION,
  hashCanonical,
} from '../generation/prompt-builder.js'
import { hashGeneratedText } from '../generation/generation-policy.js'
import { OutboxDispatcher, type TenantCatalog } from '../outbox/outbox-dispatcher.js'
import { JobRunner } from '../processors/job-runner.js'
import { TextGenerationProcessor } from '../processors/text-generation.processor.js'
import { closeJobQueue, createJobQueue, type AivoyaJobQueue } from '../queues/job-queue.js'
import { JobReconciler } from '../reconciler/job-reconciler.js'

const PROMPT_SENTINEL = 'PROMPT_TEXT_SENTINEL'
const NEW_KNOWLEDGE_SENTINEL = 'NEW_KNOWLEDGE_MUST_NOT_DRIFT'
const OLD_BRAND_SENTINEL = 'OLD_BRAND_SNAPSHOT'
const NEW_BRAND_SENTINEL = 'NEW_BRAND_MUST_NOT_DRIFT'
const OLD_FORBIDDEN_SENTINEL = 'OLD_FORBIDDEN_CLAIM'
const NEW_FORBIDDEN_SENTINEL = 'NEW_FORBIDDEN_MUST_NOT_DRIFT'
const OLD_DISCLAIMER_SENTINEL = 'OLD_REQUIRED_DISCLAIMER'
const NEW_DISCLAIMER_SENTINEL = 'NEW_DISCLAIMER_MUST_NOT_DRIFT'
const OLD_COMPANY_FACT_SENTINEL = 'OLD_COMPANY_FACT'
const NEW_COMPANY_FACT_SENTINEL = 'NEW_COMPANY_FACT_MUST_NOT_DRIFT'
const SIGNED_URL_SENTINEL = 'SIGNED_URL_SENTINEL'
const API_KEY_SENTINEL = 'API_KEY_SENTINEL'
const OUTPUT_SENTINEL = 'OUTPUT_BODY_SENTINEL'
const UNKNOWN_PROVIDER_SENTINEL = 'UNKNOWN_PROVIDER_ERROR_SENTINEL'
const SAFE_PAYLOAD_FORBIDDEN = [
  PROMPT_SENTINEL,
  NEW_KNOWLEDGE_SENTINEL,
  OLD_BRAND_SENTINEL,
  NEW_BRAND_SENTINEL,
  OLD_FORBIDDEN_SENTINEL,
  NEW_FORBIDDEN_SENTINEL,
  OLD_DISCLAIMER_SENTINEL,
  NEW_DISCLAIMER_SENTINEL,
  OLD_COMPANY_FACT_SENTINEL,
  NEW_COMPANY_FACT_SENTINEL,
  SIGNED_URL_SENTINEL,
  API_KEY_SENTINEL,
  OUTPUT_SENTINEL,
  UNKNOWN_PROVIDER_SENTINEL,
] as const

describe('text generation crash, retry, and terminal recovery', () => {
  let fixture: RecoveryFixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('A: freezes exact provenance and original brand snapshot before a provider-call crash', async () => {
    let crashOnce = true
    fixture = await createRecoveryFixture({
      afterInputsFrozenBeforeProvider: async () => {
        if (!crashOnce) return
        crashOnce = false
        throw new InjectedProcessCrash('after inputs frozen')
      },
    })
    await fixture.dispatch()
    await fixture.claimForDirectProcessorCrash()

    await expect(fixture.executeProcessorDirectly(1)).rejects.toThrow(InjectedProcessCrash)
    const fault = await fixture.readState()
    expectFrozenFault(fault, fixture)
    expect(fixture.providerCalls()).toBe(0)
    const originalStartedAt = fault.generations[0]!.startedAt!

    const changed = await fixture.publishNewKnowledgeAndBrand(originalStartedAt)
    await fixture.reconcileKilledDelivery()
    await fixture.dispatch()
    await fixture.runBullToCompletion()

    await fixture.assertSucceeded({ attemptCount: 2, providerCalls: 1 })
    const prompt = fixture.providerPrompts()[0]!
    for (const knowledgeVersionId of fixture.knowledgeVersionIds) {
      expect(prompt).toContain(knowledgeVersionId)
    }
    for (const body of fixture.knowledgeBodies) expect(prompt).toContain(body)
    for (const value of Object.values(fixture.brandSnapshot).flat()) {
      expect(prompt).toContain(value)
    }
    expect(prompt).not.toContain(changed.knowledgeVersionId)
    expect(prompt).not.toContain(NEW_KNOWLEDGE_SENTINEL)
    expect(prompt).not.toContain(NEW_BRAND_SENTINEL)
    expect(prompt).not.toContain(NEW_FORBIDDEN_SENTINEL)
    expect(prompt).not.toContain(NEW_DISCLAIMER_SENTINEL)
    expect(prompt).not.toContain(NEW_COMPANY_FACT_SENTINEL)
    const recovered = await fixture.readState()
    expect(recovered.generations[0]!.startedAt).toEqual(originalStartedAt)
    expect(recovered.generations[0]!.inputs.map(({ knowledgeVersionId }) => knowledgeVersionId))
      .toEqual(fixture.knowledgeVersionIds)
    expectGenerationIdentity(recovered, fixture)
    expectJobEventNames(recovered, successfulJobEvents())
    await fixture.assertOnlyBullCompleted()
  })

  it('B: leaves no partial result after validated provider output and before the asset transaction', async () => {
    let crashOnce = true
    fixture = await createRecoveryFixture({
      afterProviderResultBeforeCommit: async () => {
        if (!crashOnce) return
        crashOnce = false
        throw new InjectedProcessCrash('after provider result')
      },
    })
    await fixture.dispatch()
    await fixture.claimForDirectProcessorCrash()

    await expect(fixture.executeProcessorDirectly(1)).rejects.toThrow(InjectedProcessCrash)
    const fault = await fixture.readState()
    expectFrozenFault(fault, fixture)
    expect(fixture.providerCalls()).toBe(1)

    await fixture.reconcileKilledDelivery()
    await fixture.dispatch()
    await fixture.runBullToCompletion()

    await fixture.assertSucceeded({ attemptCount: 2, providerCalls: 2 })
    const recovered = await fixture.readState()
    expectJobEventNames(recovered, successfulJobEvents())
    await fixture.assertOnlyBullCompleted()
  })

  it('C: replays the committed generation after a real Bull Worker dies before ACK', async () => {
    let gateFirstDelivery = true
    let entered!: () => void
    let release!: () => void
    const atBoundary = new Promise<void>((resolve) => { entered = resolve })
    const killedProcess = new Promise<void>((resolve) => { release = resolve })
    fixture = await createRecoveryFixture({
      afterProcessorResultBeforeSuccess: async () => {
        if (!gateFirstDelivery) return
        gateFirstDelivery = false
        entered()
        await killedProcess
      },
    })
    const firstWorker = fixture.createBullWorker({
      autorun: false,
      lockDuration: 100,
      skipLockRenewal: true,
      skipStalledCheck: true,
      stalledInterval: 25,
    })
    let firstCompleted = 0
    firstWorker.worker.on('completed', () => { firstCompleted += 1 })
    await firstWorker.worker.waitUntilReady()
    firstWorker.start()
    await fixture.dispatch()

    await atBoundary
    const fault = await fixture.readState()
    expect(fault.job).toMatchObject({ status: 'RUNNING', attemptCount: 1 })
    expect(fault.outbox).toMatchObject({ status: 'DISPATCHED', attempts: 1 })
    expect(fault.generations).toHaveLength(1)
    expect(fault.generations[0]).toMatchObject({
      status: 'SUCCEEDED',
      responseHash: hashGeneratedText({
        body: successfulBody(),
        citations: fixture.knowledgeVersionIds,
      }),
      inputTokens: 21,
      outputTokens: 8,
      settledUnits: CONTENT_GENERATION_QUOTA_AMOUNT,
      completedAt: expect.any(Date),
      responseSnapshot: {
        body: successfulBody(),
        citations: fixture.knowledgeVersionIds,
      },
    })
    expectCommittedDomain(fault, fixture)
    expect(fault.attempts).toEqual([])
    expectLedger(fault, fixture, ['RESERVE'])
    expect(fault.quotaBucket).toMatchObject({ usedValue: 0n, reservedValue: 1n })
    expect(fault.deadLetters).toEqual([])
    expect(terminalJobEvents(fault)).toEqual([])
    expectJobEventNames(fault, [
      'job.accepted',
      'job.queued',
      'job.running',
      ...progressEvents(6),
    ])
    expect(fixture.providerCalls()).toBe(1)
    const firstDelivery = await fixture.queue.getJob(fixture.bullJobId)
    expect(firstDelivery).toBeDefined()
    await expect(firstDelivery!.getState()).resolves.toBe('active')
    expect(firstCompleted).toBe(0)

    let checker: Worker<JobEnvelope> | undefined
    const checkerErrors: Error[] = []
    let secondWorker: BullWorkerHarness | undefined
    let secondCompleted = 0
    try {
      await firstWorker.worker.close(true)
      checker = new Worker<JobEnvelope>(fixture.queue.name, null, {
        autorun: false,
        connection: fixture.queue.redisConnection.duplicate(),
        prefix: fixture.reliability.bullmqPrefix,
        lockDuration: 100,
        stalledInterval: 25,
      })
      checker.on('error', (error) => { checkerErrors.push(error) })
      const stalled = waitForStalled(checker, fixture.bullJobId)
      await checker.waitUntilReady()
      await checker.startStalledCheckTimer()
      await stalled
      await checker.close(true)
      checker = undefined

      await fixture.reconcileKilledDelivery()
      secondWorker = fixture.createBullWorker({ autorun: false })
      secondWorker.worker.on('completed', () => { secondCompleted += 1 })
      const completed = waitForCompleted(secondWorker.worker, fixture.bullJobId)
      await secondWorker.worker.waitUntilReady()
      secondWorker.start()
      await fixture.dispatch()
      const acknowledged = await completed

      expect(acknowledged.id).toBe(fixture.bullJobId)
      await fixture.assertSucceeded({ attemptCount: 2, providerCalls: 1 })
      const redisJob = await fixture.queue.getJob(fixture.bullJobId)
      expect(redisJob).toBeDefined()
      await expect(redisJob!.getState()).resolves.toBe('completed')
      expect(redisJob!.finishedOn).toEqual(expect.any(Number))
      expect(firstCompleted).toBe(0)
      expect(secondCompleted).toBe(1)
      expect(firstWorker.errors).toEqual([])
      expect(secondWorker.errors).toEqual([])
      expect(checkerErrors).toEqual([])
    } finally {
      await checker?.close(true)
      await secondWorker?.worker.close(true)
      release()
      await withTimeout(firstWorker.runSettled, 2_000, 'first Bull processor did not settle')
    }
    await fixture.assertSucceeded({ attemptCount: 2, providerCalls: 1 })
    expectJobEventNames(await fixture.readState(), [
      'job.accepted',
      'job.queued',
      'job.running',
      ...progressEvents(6),
      'job.running',
      'job.succeeded',
    ])
    await fixture.assertOnlyBullCompleted()
    expect(firstCompleted).toBe(0)
    expect(secondCompleted).toBe(1)
  })

  it.each([
    {
      name: 'malformed output',
      step: { value: { body: '', citations: [] } },
      code: 'GENERATION_OUTPUT_INVALID',
    },
    {
      name: 'unknown citation',
      step: { value: { body: successfulBody(), citations: [randomUUID()] } },
      code: 'GENERATION_POLICY_REJECTED',
    },
    {
      name: 'unsupported numeric claim',
      step: {
        value: {
          body: `The product is verified for 37% performance and reduces rework. ${OLD_DISCLAIMER_SENTINEL}`,
          citations: [] as string[],
        },
        useFixtureCitations: true,
      },
      code: 'GENERATION_POLICY_REJECTED',
    },
    {
      name: 'terminal provider failure',
      step: { error: new LlmProviderError('LLM_AUTHENTICATION_FAILED', false) },
      code: 'LLM_AUTHENTICATION_FAILED',
    },
    {
      name: 'unknown provider failure with secret-bearing message',
      step: {
        error: new Error(
          `${UNKNOWN_PROVIDER_SENTINEL} ${PROMPT_SENTINEL} ${OUTPUT_SENTINEL} `
          + 'https://signed.example/object?token=secret sk-generation-recovery-secret',
        ),
      },
      code: 'UNEXPECTED_JOB_ERROR',
    },
  ])('$name creates no asset and releases its reservation exactly once', async ({ step, code }) => {
    fixture = await createRecoveryFixture({
      providerSteps: [{
        ...step,
        ...(step.useFixtureCitations ? { useFixtureCitations: true } : {}),
      }],
    })

    await expect(fixture.run()).rejects.toThrow(code)

    await fixture.assertTerminal(code)
    const beforeReplay = terminalCardinality(await fixture.readState())
    await expect(fixture.run()).resolves.toBeUndefined()
    await fixture.assertTerminal(code)
    expect(terminalCardinality(await fixture.readState())).toEqual(beforeReplay)
    expect(fixture.providerCalls()).toBe(1)
  })

  it.each([
    ['provider timeout', 'LLM_TIMEOUT'],
    ['retryable rate limit', 'LLM_THROTTLED'],
  ] as const)('%s retains the reservation and commits it once after retry', async (_name, code) => {
    fixture = await createRecoveryFixture({
      providerSteps: [
        { error: new LlmProviderError(code, true) },
        { value: successfulOutputPlaceholder(), useFixtureCitations: true },
      ],
    })

    await expect(fixture.run()).rejects.toThrow(code)
    const retry = await fixture.readState()
    expect(retry.job).toMatchObject({ status: 'QUEUED', attemptCount: 1, errorCode: code })
    expect(retry.generations[0]).toMatchObject({
      status: 'FAILED',
      errorCode: code,
      settledUnits: 0n,
    })
    expect(retry.assets).toEqual([])
    expect(retry.assetVersions).toEqual([])
    expect(retry.generatedAudits).toEqual([])
    expect(retry.assetEvents).toEqual([])
    expect(retry.deadLetters).toEqual([])
    expect(terminalJobEvents(retry)).toEqual([])
    expectJobEventNames(retry, [
      'job.accepted',
      'job.queued',
      'job.running',
      ...progressEvents(4),
    ])
    expect(retry.attempts).toEqual([
      expect.objectContaining({ attemptNumber: 1, outcome: 'RETRY', errorCode: code }),
    ])
    expectLedger(retry, fixture, ['RESERVE'])
    expect(retry.quotaBucket).toMatchObject({ usedValue: 0n, reservedValue: 1n })

    await fixture.run()

    await fixture.assertSucceeded({ attemptCount: 2, providerCalls: 2, attempts: ['RETRY', 'SUCCEEDED'] })
    expectJobEventNames(await fixture.readState(), [
      'job.accepted',
      'job.queued',
      'job.running',
      ...progressEvents(4),
      'job.running',
      ...progressEvents(6),
      'job.succeeded',
    ])
  })
})

class InjectedProcessCrash extends Error {
  override readonly name = 'InjectedProcessCrash'
}

type ProviderStep = Readonly<{
  value?: unknown
  error?: Error
  useFixtureCitations?: boolean
}>

type RecoveryOptions = Readonly<{
  afterInputsFrozenBeforeProvider?: () => Promise<void>
  afterProviderResultBeforeCommit?: () => Promise<void>
  afterProcessorResultBeforeSuccess?: () => Promise<void>
  providerSteps?: readonly ProviderStep[]
}>

type BullWorkerHarness = Readonly<{
  worker: Worker<JobEnvelope>
  runSettled: Promise<void>
  errors: readonly Error[]
  start(): void
}>

type BullWorkerOptions = Readonly<{
  autorun?: boolean
  lockDuration?: number
  skipLockRenewal?: boolean
  skipStalledCheck?: boolean
  stalledInterval?: number
}>

type RecoveryState = Awaited<ReturnType<typeof readRecoveryState>>

interface RecoveryFixture {
  readonly queue: AivoyaJobQueue
  readonly reliability: NodeConfig['reliability']
  readonly tenantId: string
  readonly actorId: string
  readonly jobId: string
  readonly generationRecordId: string
  readonly productId: string
  readonly productFileId: string
  readonly bullJobId: string
  readonly knowledgeVersionIds: readonly string[]
  readonly knowledgeBodies: readonly string[]
  readonly requestSnapshot: Readonly<Record<string, unknown>>
  readonly brandSnapshot: Readonly<{
    voice: readonly string[]
    forbiddenClaims: readonly string[]
    requiredDisclaimers: readonly string[]
    companyFacts: readonly string[]
  }>
  createBullWorker(options?: BullWorkerOptions): BullWorkerHarness
  dispatch(): Promise<void>
  run(): Promise<void>
  runBullToCompletion(): Promise<void>
  executeProcessorDirectly(attemptNumber: number): Promise<void>
  claimForDirectProcessorCrash(): Promise<void>
  reconcileKilledDelivery(): Promise<void>
  publishNewKnowledgeAndBrand(startedAt: Date): Promise<{ knowledgeVersionId: string }>
  providerCalls(): number
  providerPrompts(): readonly string[]
  assertOnlyBullCompleted(): Promise<void>
  readState(): Promise<RecoveryState>
  assertSucceeded(expected: {
    attemptCount: number
    providerCalls: number
    attempts?: readonly string[]
  }): Promise<void>
  assertTerminal(code: string): Promise<void>
  close(): Promise<void>
}

async function createRecoveryFixture(options: RecoveryOptions = {}): Promise<RecoveryFixture> {
  const postgres = getPostgres16Fixture()
  const redisUrl = inject('aivoyaRedisUrl')
  const admin = postgres.createAdminClient()
  const app = createDatabaseClient(postgres.urls.app)
  const worker = createDatabaseClient(postgres.urls.worker)
  const reliability = loadNodeConfig({
    APP_ENV: 'test',
    NODE_ENV: 'test',
    DATABASE_URL: postgres.urls.worker,
    REDIS_URL: redisUrl,
    WEB_ORIGIN: 'http://127.0.0.1:3344',
    BULLMQ_PREFIX: `aivoya:generation-recovery:${randomUUID()}`,
  }, 'worker').reliability
  const queue = createJobQueue(redisUrl, reliability)
  await queue.waitUntilReady()

  const actor = await admin.user.create({ data: {
    emailNormalized: `generation-recovery-${randomUUID()}@aivoya.local`,
    displayName: 'Generation recovery actor',
  } })
  const tenant = await admin.tenant.create({ data: {
    slug: `generation-recovery-${randomUUID()}`,
    name: 'Generation recovery tenant',
    createdById: actor.id,
  } })
  const tenantContext = (): TenantTransactionContext => ({
    tenantId: tenant.id,
    actorId: actor.id,
    requestId: randomUUID(),
  })
  const periodKey = contentGenerationPeriodKey()
  await seedGenerationQuota(admin, tenant.id, periodKey)
  const source = await seedGenerationSource(admin, tenant.id, actor.id)
  const outbox = new OutboxStore({
    batchSize: reliability.outboxBatchSize,
    leaseMs: reliability.outboxLeaseMs,
    maxAttempts: reliability.outboxMaxAttempts,
    maxAgeMs: reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
    maxDelayMs: reliability.outboxMaxDelayMs,
  })
  const events = new EventStore()
  const audit = new AuditService()
  const quota = new QuotaService()
  const generations = new GenerationStore(new JobStore(outbox, events))
  const jobId = randomUUID()
  const generationRecordId = randomUUID()
  const requestSnapshot = {
    productId: source.productId,
    purpose: 'VALUE_PROPOSITION',
    channel: 'GENERAL',
    market: 'US',
    language: 'en-US',
    targetRole: 'engineer',
    tone: 'professional',
  } as const
  const requestHash = hashCanonical(requestSnapshot)
  const acceptedContext = tenantContext()
  await runTransaction(app, acceptedContext, async (tx) => {
    const accepted = await generations.createPending(tx, {
      jobId,
      generationRecordId,
      tenantId: tenant.id,
      actorId: actor.id,
      requestId: acceptedContext.requestId,
      correlationId: randomUUID(),
      businessKey: `generation-recovery:${randomUUID()}`,
      purpose: requestSnapshot.purpose,
      promptTemplateKey: GENERATION_PROMPT_TEMPLATE_KEY,
      promptTemplateVersion: GENERATION_PROMPT_TEMPLATE_VERSION,
      requestHash,
      requestSnapshot,
      reservedUnits: CONTENT_GENERATION_QUOTA_AMOUNT,
      maxAttempts: reliability.jobAttempts,
    }, async () => {
      await quota.reserve(tx, acceptedContext, {
        entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
        periodKey,
        amount: CONTENT_GENERATION_QUOTA_AMOUNT,
        operationKey: jobQuotaOperationKeys(jobId, 0).reserve,
      })
    })
    await audit.append(tx, acceptedContext, {
      action: 'CONTENT_GENERATION_ACCEPTED',
      resourceType: 'generation_record',
      resourceId: accepted.record.id,
      outcome: 'SUCCESS',
      after: {
        backgroundJobId: accepted.job.id,
        productId: source.productId,
        purpose: requestSnapshot.purpose,
        channel: requestSnapshot.channel,
        language: requestSnapshot.language,
        inputKnowledgeCount: source.knowledgeVersionIds.length,
        requestHash,
      },
    })
  })

  const provider = deterministicProvider(
    source.knowledgeVersionIds,
    options.providerSteps ?? [{ value: successfulOutputPlaceholder(), useFixtureCitations: true }],
  )
  const processor = new TextGenerationProcessor({
    llm: provider.llm,
    providerKey: 'deterministic-provider',
    model: 'generation-recovery-model',
    generations,
    assets: new AssetStore(),
    audit,
    events,
    ...(options.afterInputsFrozenBeforeProvider
      ? { afterInputsFrozenBeforeProvider: options.afterInputsFrozenBeforeProvider }
      : {}),
    ...(options.afterProviderResultBeforeCommit
      ? { afterProviderResultBeforeCommit: options.afterProviderResultBeforeCommit }
      : {}),
    runTransaction: (context, callback) => runTransaction(worker, context, callback),
  })
  const runner = new JobRunner(
    new Map([['content.generate-text.v1', processor]]),
    reliability,
    quota,
    options.afterProcessorResultBeforeSuccess
      ? { afterProcessorResultBeforeSuccess: options.afterProcessorResultBeforeSuccess }
      : undefined,
  )
  const tenants: TenantCatalog = { listActiveTenantIds: async () => [tenant.id] }
  const envelope: JobEnvelope = {
    jobId,
    tenantId: tenant.id,
    generation: 0,
    type: 'content.generate-text.v1',
    schemaVersion: 1,
  }
  const bullJobId = `${jobId}-0`
  const bullWorkers = new Set<Worker<JobEnvelope>>()
  let dispatcherOrdinal = 0

  const fixture: RecoveryFixture = {
    queue,
    reliability,
    tenantId: tenant.id,
    actorId: actor.id,
    jobId,
    generationRecordId,
    productId: source.productId,
    productFileId: source.productFileId,
    bullJobId,
    knowledgeVersionIds: source.knowledgeVersionIds,
    knowledgeBodies: source.knowledgeBodies,
    requestSnapshot,
    brandSnapshot: source.brandSnapshot,
    createBullWorker(workerOptions = {}) {
      let settled!: () => void
      const runSettled = new Promise<void>((resolve) => { settled = resolve })
      const errors: Error[] = []
      const bullWorker = new Worker<JobEnvelope>(
        queue.name,
        async (job) => {
          try {
            await runner.run(job)
          } finally {
            settled()
          }
        },
        {
          connection: queue.redisConnection.duplicate(),
          prefix: reliability.bullmqPrefix,
          concurrency: 1,
          ...workerOptions,
        },
      )
      bullWorker.on('error', (error) => { errors.push(error) })
      bullWorkers.add(bullWorker)
      return {
        worker: bullWorker,
        runSettled,
        errors,
        start() {
          void bullWorker.run().catch((error: unknown) => {
            errors.push(error instanceof Error ? error : new Error(String(error)))
          })
        },
      }
    },
    async dispatch() {
      dispatcherOrdinal += 1
      const dispatcher = new OutboxDispatcher(
        queue,
        tenants,
        `generation-recovery-dispatcher-${dispatcherOrdinal}-${randomUUID()}`,
        reliability,
      )
      await expect(dispatcher.tick()).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 })
    },
    async run() {
      await runner.run({ data: envelope, attemptsMade: 0 } as Job<JobEnvelope>)
    },
    async runBullToCompletion() {
      const harness = fixture.createBullWorker({ autorun: false })
      const completed = waitForCompleted(harness.worker, bullJobId)
      await harness.worker.waitUntilReady()
      harness.start()
      try {
        const acknowledged = await completed
        expect(acknowledged.id).toBe(bullJobId)
      } finally {
        await harness.worker.close()
      }
      expect(harness.errors).toEqual([])
    },
    async executeProcessorDirectly(attemptNumber) {
      await processor.execute({ generationRecordId }, {
        tenantId: tenant.id,
        jobId,
        generation: 0,
        attemptNumber,
        maxAttempts: reliability.jobAttempts,
        signal: new AbortController().signal,
        reportProgress: async () => undefined,
      })
    },
    async claimForDirectProcessorCrash() {
      await admin.backgroundJob.update({
        where: { id: jobId },
        data: {
          status: 'RUNNING',
          attemptCount: 1,
          startedAt: new Date(),
          heartbeatAt: new Date(),
          resourceVersion: { increment: 1 },
        },
      })
    },
    async reconcileKilledDelivery() {
      const delivery = await queue.getJob(bullJobId)
      await delivery?.remove()
      await admin.backgroundJob.update({
        where: { id: jobId },
        data: { heartbeatAt: new Date(Date.now() - reliability.jobStaleAfterMs - 1) },
      })
      const reconciler = new JobReconciler(queue, tenants, reliability)
      await expect(reconciler.tick()).resolves.toMatchObject({ stale: 1, rebuilt: 1 })
      await expect(admin.backgroundJob.findUniqueOrThrow({ where: { id: jobId } }))
        .resolves.toMatchObject({ status: 'QUEUED', attemptCount: 1, generation: 0 })
    },
    async publishNewKnowledgeAndBrand(startedAt) {
      const original = await admin.knowledgeVersion.findUniqueOrThrow({
        where: { id: source.knowledgeVersionIds[0] },
        select: { entryId: true },
      })
      const newerAt = new Date(startedAt.getTime() + 10_000)
      const knowledge = await admin.knowledgeVersion.create({ data: {
        tenantId: tenant.id,
        entryId: original.entryId,
        versionNumber: 2,
        title: 'New current fact',
        body: `${NEW_KNOWLEDGE_SENTINEL} performance is 99%.`,
        confidence: 99,
        origin: 'HUMAN_REVISED',
        createdById: actor.id,
        createdAt: newerAt,
      } })
      await admin.knowledgeEvidence.create({ data: {
        tenantId: tenant.id,
        knowledgeVersionId: knowledge.id,
        productFileId: source.productFileId,
        locatorType: 'WHOLE_FILE',
        excerpt: NEW_KNOWLEDGE_SENTINEL,
        excerptSha256: createHash('sha256').update(NEW_KNOWLEDGE_SENTINEL).digest('hex'),
        confidence: 99,
      } })
      await admin.knowledgeEntry.update({
        where: { id: original.entryId },
        data: { currentVersionNumber: 2, version: { increment: 1 } },
      })
      await admin.brandProfileVersion.create({ data: {
        tenantId: tenant.id,
        profileId: source.brandProfileId,
        versionNumber: 2,
        voice: NEW_BRAND_SENTINEL,
        forbiddenClaims: [NEW_FORBIDDEN_SENTINEL],
        requiredDisclaimers: [NEW_DISCLAIMER_SENTINEL],
        companyFacts: [NEW_COMPANY_FACT_SENTINEL],
        createdById: actor.id,
        createdAt: newerAt,
      } })
      await admin.brandProfile.update({
        where: { id: source.brandProfileId },
        data: { currentVersionNumber: 2, version: { increment: 1 }, updatedById: actor.id },
      })
      return { knowledgeVersionId: knowledge.id }
    },
    providerCalls: () => provider.complete.mock.calls.length,
    providerPrompts: () => provider.prompts,
    async assertOnlyBullCompleted() {
      const jobs = await queue.getJobs(['waiting', 'active', 'completed', 'failed', 'delayed', 'paused'])
      expect(jobs.map(({ id }) => id)).toEqual([bullJobId])
      await expect(jobs[0]!.getState()).resolves.toBe('completed')
      expect(jobs[0]!.finishedOn).toEqual(expect.any(Number))
    },
    readState: () => readRecoveryState(admin, tenant.id, jobId, source.productId),
    async assertSucceeded(expected) {
      const state = await fixture.readState()
      expectGenerationIdentity(state, fixture)
      expect(state.job).toMatchObject({
        status: 'SUCCEEDED',
        attemptCount: expected.attemptCount,
        progress: 100,
        result: {
          assetId: state.assets[0]!.id,
          generationRecordId,
          assetVersionNumber: 1,
        },
      })
      expectCommittedDomain(state, fixture)
      expect(state.generations[0]).toMatchObject({
        status: 'SUCCEEDED',
        providerKey: 'deterministic-provider',
        model: 'generation-recovery-model',
        inputTokens: 21,
        outputTokens: 8,
        reservedUnits: 1n,
        settledUnits: 1n,
        completedAt: expect.any(Date),
        responseSnapshot: {
          body: successfulBody(),
          citations: source.knowledgeVersionIds,
        },
      })
      expect(state.generations[0]!.requestHash)
        .toBe(hashCanonical(state.generations[0]!.requestSnapshot))
      expect(state.generations[0]!.responseHash).toBe(hashGeneratedText({
        body: successfulBody(),
        citations: source.knowledgeVersionIds,
      }))
      expect(state.attempts.map(({ outcome }) => outcome))
        .toEqual(expected.attempts ?? ['SUCCEEDED'])
      expect(state.attempts.map(({ attemptNumber }) => attemptNumber))
        .toEqual(expected.attempts === undefined
          ? [expected.attemptCount]
          : expected.attempts.map((_outcome, index) => index + 1))
      expect(state.deadLetters).toEqual([])
      expect(terminalJobEvents(state)).toEqual(['job.succeeded'])
      expectLedger(state, fixture, ['RESERVE', 'COMMIT'])
      expect(state.quotaBucket).toMatchObject({ usedValue: 1n, reservedValue: 0n })
      expect(provider.complete.mock.calls).toHaveLength(expected.providerCalls)
      expectSafePayloads(state)
    },
    async assertTerminal(code) {
      const state = await fixture.readState()
      expectGenerationIdentity(state, fixture)
      expect(state.job).toMatchObject({
        status: 'DEAD',
        attemptCount: 1,
        errorCode: code,
      })
      expect(state.generations).toHaveLength(1)
      expect(state.generations[0]).toMatchObject({
        status: 'FAILED',
        errorCode: code,
        settledUnits: 0n,
      })
      expect(state.assets).toEqual([])
      expect(state.assetVersions).toEqual([])
      expect(state.generatedAudits).toEqual([])
      expect(state.assetEvents).toEqual([])
      expect(state.attempts).toEqual([
        expect.objectContaining({ attemptNumber: 1, outcome: 'DEAD', errorCode: code }),
      ])
      expect(state.deadLetters).toEqual([
        expect.objectContaining({ generation: 0, reasonCode: code }),
      ])
      expect(terminalJobEvents(state)).toEqual(['job.failed'])
      expectLedger(state, fixture, ['RESERVE', 'RELEASE'])
      expect(state.quotaBucket).toMatchObject({ usedValue: 0n, reservedValue: 0n })
      expectJobEventNames(state, [
        'job.accepted',
        'job.queued',
        'job.running',
        ...progressEvents(4),
        'job.failed',
      ])
      expectSafePayloads(state)
    },
    async close() {
      try {
        await queue.obliterate({ force: true })
      } finally {
        await Promise.allSettled([
          ...Array.from(bullWorkers, (bullWorker) => bullWorker.close(true)),
          closeJobQueue(queue),
          admin.$disconnect(),
          app.$disconnect(),
          worker.$disconnect(),
        ])
      }
    },
  }
  return fixture
}

function expectFrozenFault(state: RecoveryState, fixture: RecoveryFixture): void {
  expectGenerationIdentity(state, fixture)
  expect(state.job).toMatchObject({ status: 'RUNNING', attemptCount: 1 })
  expect(state.outbox).toMatchObject({ status: 'DISPATCHED', attempts: 1 })
  expect(state.generations).toHaveLength(1)
  expect(state.generations[0]).toMatchObject({
    id: fixture.generationRecordId,
    backgroundJobId: fixture.jobId,
    status: 'RUNNING',
    providerKey: 'deterministic-provider',
    model: 'generation-recovery-model',
    responseHash: null,
    responseSnapshot: null,
    inputTokens: null,
    outputTokens: null,
    settledUnits: null,
    completedAt: null,
    errorCode: null,
  })
  expect(state.generations[0]!.startedAt).toEqual(expect.any(Date))
  expect(state.generations[0]!.inputs.map(({ knowledgeVersionId, ordinal }) => ({
    knowledgeVersionId,
    ordinal,
  }))).toEqual(fixture.knowledgeVersionIds.map((knowledgeVersionId, ordinal) => ({
    knowledgeVersionId,
    ordinal,
  })))
  expect(state.assets).toEqual([])
  expect(state.assetVersions).toEqual([])
  expect(state.generatedAudits).toEqual([])
  expect(state.assetEvents).toEqual([])
  expect(state.attempts).toEqual([])
  expect(state.deadLetters).toEqual([])
  expect(state.acceptedAudits).toHaveLength(1)
  expect(terminalJobEvents(state)).toEqual([])
  expectJobEventNames(state, ['job.accepted', 'job.queued'])
  expectLedger(state, fixture, ['RESERVE'])
  expect(state.quotaBucket).toMatchObject({ usedValue: 0n, reservedValue: 1n })
  expectSafePayloads(state)
}

function terminalJobEvents(state: RecoveryState): string[] {
  return state.events
    .filter(({ aggregateId }) => aggregateId === state.job.id)
    .map(({ name }) => name)
    .filter((name) => name === 'job.succeeded' || name === 'job.failed')
}

function expectJobEventNames(state: RecoveryState, expected: readonly string[]): void {
  expect(state.events
    .filter(({ aggregateId }) => aggregateId === state.job.id)
    .map(({ name }) => name)).toEqual(expected)
}

function progressEvents(count: number): string[] {
  return Array.from({ length: count }, () => 'job.progress')
}

function successfulJobEvents(): string[] {
  return [
    'job.accepted',
    'job.queued',
    'job.running',
    ...progressEvents(6),
    'job.succeeded',
  ]
}

function terminalCardinality(state: RecoveryState) {
  return {
    jobStatus: state.job.status,
    attemptCount: state.job.attemptCount,
    attempts: state.attempts.map(({ attemptNumber, outcome, errorCode }) => ({
      attemptNumber,
      outcome,
      errorCode,
    })),
    ledger: state.ledger.map(({ action, operationKey }) => ({ action, operationKey })),
    deadLetters: state.deadLetters.map(({ id, reasonCode }) => ({ id, reasonCode })),
    terminalEvents: terminalJobEvents(state),
  }
}

function expectCommittedDomain(state: RecoveryState, fixture: RecoveryFixture): void {
  expectGenerationIdentity(state, fixture)
  expect(state.generations).toHaveLength(1)
  expect(state.generations[0]!.inputs).toHaveLength(fixture.knowledgeVersionIds.length)
  state.generations[0]!.inputs.forEach((input, ordinal) => {
    expect(input).toMatchObject({
      tenantId: fixture.tenantId,
      generationRecordId: fixture.generationRecordId,
      knowledgeVersionId: fixture.knowledgeVersionIds[ordinal],
      ordinal,
      knowledgeVersion: {
        id: fixture.knowledgeVersionIds[ordinal],
        body: fixture.knowledgeBodies[ordinal],
        entry: { productId: fixture.productId },
        evidence: [
          expect.objectContaining({ productFileId: fixture.productFileId }),
        ],
      },
    })
    expect(input.knowledgeVersion.evidence).toHaveLength(1)
  })
  expect(state.assets).toHaveLength(1)
  expect(state.assets[0]).toMatchObject({
    tenantId: fixture.tenantId,
    productId: fixture.productId,
    kind: 'COPY',
    status: 'DRAFT',
    folderId: null,
    currentVersionNumber: 1,
    createdById: fixture.actorId,
    updatedById: fixture.actorId,
  })
  expect(state.assetVersions).toEqual([
    expect.objectContaining({
      tenantId: fixture.tenantId,
      assetId: state.assets[0]!.id,
      versionNumber: 1,
      body: successfulBody(),
      generationRecordId: fixture.generationRecordId,
      createdById: fixture.actorId,
    }),
  ])
  expect(state.generatedAudits).toHaveLength(1)
  expect(state.generatedAudits[0]).toMatchObject({
    action: 'CONTENT_ASSET_GENERATED',
    resourceId: state.assets[0]!.id,
  })
  expect(state.acceptedAudits).toHaveLength(1)
  expect(state.assetEvents).toHaveLength(1)
  expect(state.assetEvents[0]).toMatchObject({
    name: 'asset.created',
    aggregateId: state.assets[0]!.id,
  })
}

function expectGenerationIdentity(state: RecoveryState, fixture: RecoveryFixture): void {
  expect(state.generations).toHaveLength(1)
  expect(state.job).toMatchObject({
    id: fixture.jobId,
    tenantId: fixture.tenantId,
    type: 'content.generate-text.v1',
    generation: 0,
    requestedById: fixture.actorId,
    input: { generationRecordId: fixture.generationRecordId },
  })
  expect(state.generations[0]).toMatchObject({
    id: fixture.generationRecordId,
    tenantId: fixture.tenantId,
    backgroundJobId: fixture.jobId,
    purpose: 'VALUE_PROPOSITION',
    promptTemplateKey: GENERATION_PROMPT_TEMPLATE_KEY,
    promptTemplateVersion: GENERATION_PROMPT_TEMPLATE_VERSION,
    requestSnapshot: fixture.requestSnapshot,
    requestHash: hashCanonical(fixture.requestSnapshot),
    createdById: fixture.actorId,
    backgroundJob: {
      id: fixture.jobId,
      type: 'content.generate-text.v1',
      generation: 0,
    },
  })
}

function expectLedger(
  state: RecoveryState,
  fixture: RecoveryFixture,
  actions: readonly ('RESERVE' | 'COMMIT' | 'RELEASE')[],
): void {
  const keys = jobQuotaOperationKeys(fixture.jobId, 0)
  expect(state.ledger.map(({ action, operationKey, reserveOperationKey }) => ({
    action,
    operationKey,
    reserveOperationKey,
  }))).toEqual(actions.map((action) => ({
    action,
    operationKey: action === 'RESERVE'
      ? keys.reserve
      : action === 'COMMIT'
        ? keys.commit
        : keys.release,
    reserveOperationKey: action === 'RESERVE' ? null : keys.reserve,
  })))
}

function expectSafePayloads(state: RecoveryState): void {
  const safePayloads = JSON.stringify({
    audits: [...state.acceptedAudits, ...state.generatedAudits],
    events: state.events,
    deadLetters: state.deadLetters,
    outbox: {
      internalPayload: state.outbox.internalPayload,
      publicPayload: state.outbox.publicPayload,
      lastError: state.outbox.lastError,
    },
    backgroundJob: {
      input: state.job.input,
      result: state.job.result,
      errorCode: state.job.errorCode,
      errorMessage: state.job.errorMessage,
    },
    attempts: state.attempts.map(({ errorClass, errorCode, errorMessage }) => ({
      errorClass,
      errorCode,
      errorMessage,
    })),
  }, (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value)
  for (const sentinel of SAFE_PAYLOAD_FORBIDDEN) {
    expect(safePayloads).not.toContain(sentinel)
  }
  expect(safePayloads).not.toContain('https://signed.example')
  expect(safePayloads).not.toContain('sk-generation-recovery-secret')
}

async function seedGenerationQuota(
  admin: DatabaseClient,
  tenantId: string,
  periodKey: string,
): Promise<void> {
  await admin.entitlementDefinition.upsert({
    where: { key: CONTENT_GENERATION_ENTITLEMENT_KEY },
    update: {},
    create: {
      key: CONTENT_GENERATION_ENTITLEMENT_KEY,
      kind: 'QUOTA',
      description: 'Text generation jobs',
      unit: 'job',
    },
  })
  const plan = await admin.plan.create({
    data: { key: `generation-recovery-${randomUUID()}`, version: 1, name: 'Generation recovery plan' },
  })
  await admin.planEntitlement.create({ data: {
    planId: plan.id,
    planVersion: plan.version,
    entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
    limitValue: 10n,
  } })
  await admin.plan.update({ where: { id: plan.id }, data: { publishedAt: new Date() } })
  const subscription = await admin.tenantSubscription.create({ data: {
    tenantId,
    planId: plan.id,
    planVersion: plan.version,
    startsAt: new Date(0),
  } })
  await admin.quotaBucket.create({ data: {
    tenantId,
    subscriptionId: subscription.id,
    entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
    periodKey,
    limitValue: 10n,
  } })
}

async function seedGenerationSource(
  admin: DatabaseClient,
  tenantId: string,
  actorId: string,
): Promise<{
  productId: string
  productFileId: string
  knowledgeVersionIds: readonly string[]
  knowledgeBodies: readonly string[]
  brandProfileId: string
  brandSnapshot: Readonly<{
    voice: readonly string[]
    forbiddenClaims: readonly string[]
    requiredDisclaimers: readonly string[]
    companyFacts: readonly string[]
  }>
}> {
  const product = await admin.product.create({ data: {
    tenantId,
    name: 'Recovery evidence product',
    description: PROMPT_SENTINEL,
    createdById: actorId,
    updatedById: actorId,
  } })
  const productFileId = randomUUID()
  const upload = await admin.fileUpload.create({ data: {
    tenantId,
    providerKey: 's3',
    providerUploadId: randomUUID(),
    objectKey: `tenants/${tenantId}/uploads/${randomUUID()}/evidence.txt`,
    originalName: 'evidence.txt',
    declaredMimeType: 'text/plain',
    declaredSize: 20n,
    detectedMimeType: 'text/plain',
    verifiedSize: 20n,
    sha256: 'b'.repeat(64),
    status: 'COMPLETED',
    partSize: 5_242_880n,
    partCount: 1,
    expiresAt: new Date(Date.now() + 60_000),
    completedAt: new Date(),
    consumedAt: new Date(),
    consumerType: 'PRODUCT_FILE',
    consumerId: productFileId,
    createdById: actorId,
  } })
  await admin.productFile.create({ data: {
    id: productFileId,
    tenantId,
    productId: product.id,
    uploadId: upload.id,
    objectKey: upload.objectKey,
    originalName: upload.originalName,
    mimeType: upload.detectedMimeType!,
    size: upload.verifiedSize!,
    sha256: upload.sha256!,
    kind: 'DOCUMENT',
    status: 'PARSED',
    createdById: actorId,
  } })
  const factBody = `${PROMPT_SENTINEL} Verified performance is 20%. `
    + `${SIGNED_URL_SENTINEL}=https://signed.example/object?token=secret `
    + `${API_KEY_SENTINEL}=sk-generation-recovery-secret`
  const benefitBody = 'The product reduces rework for engineering teams.'
  const fact = await seedKnowledge(
    admin,
    tenantId,
    actorId,
    product.id,
    productFileId,
    'FACTS',
    factBody,
  )
  const benefit = await seedKnowledge(
    admin,
    tenantId,
    actorId,
    product.id,
    productFileId,
    'BENEFITS',
    benefitBody,
  )
  const brand = await admin.brandProfile.create({ data: {
    tenantId,
    name: 'Recovery brand',
    currentVersionNumber: 1,
    createdById: actorId,
    updatedById: actorId,
  } })
  await admin.brandProfileVersion.create({ data: {
    tenantId,
    profileId: brand.id,
    versionNumber: 1,
    voice: `${OLD_BRAND_SENTINEL} Clear and factual.`,
    forbiddenClaims: [OLD_FORBIDDEN_SENTINEL],
    requiredDisclaimers: [OLD_DISCLAIMER_SENTINEL],
    companyFacts: [OLD_COMPANY_FACT_SENTINEL],
    createdById: actorId,
    createdAt: new Date(Date.now() - 60_000),
  } })
  return {
    productId: product.id,
    productFileId,
    knowledgeVersionIds: [fact, benefit],
    knowledgeBodies: [factBody, benefitBody],
    brandProfileId: brand.id,
    brandSnapshot: {
      voice: [`${OLD_BRAND_SENTINEL} Clear and factual.`],
      forbiddenClaims: [OLD_FORBIDDEN_SENTINEL],
      requiredDisclaimers: [OLD_DISCLAIMER_SENTINEL],
      companyFacts: [OLD_COMPANY_FACT_SENTINEL],
    },
  }
}

async function seedKnowledge(
  admin: DatabaseClient,
  tenantId: string,
  actorId: string,
  productId: string,
  productFileId: string,
  dimension: 'FACTS' | 'BENEFITS',
  body: string,
): Promise<string> {
  const entry = await admin.knowledgeEntry.create({ data: {
    tenantId,
    productId,
    dimension,
    currentVersionNumber: 1,
    createdById: actorId,
    updatedById: actorId,
  } })
  const version = await admin.knowledgeVersion.create({ data: {
    tenantId,
    entryId: entry.id,
    versionNumber: 1,
    title: `${dimension} recovery evidence`,
    body,
    confidence: 95,
    origin: 'HUMAN_REVISED',
    createdById: actorId,
  } })
  await admin.knowledgeEvidence.create({ data: {
    tenantId,
    knowledgeVersionId: version.id,
    productFileId,
    locatorType: 'WHOLE_FILE',
    excerpt: `${dimension} recovery source`,
    excerptSha256: createHash('sha256').update(`${dimension}:${version.id}`).digest('hex'),
    confidence: 95,
  } })
  return version.id
}

function deterministicProvider(
  knowledgeVersionIds: readonly string[],
  configuredSteps: readonly ProviderStep[],
) {
  const steps = [...configuredSteps]
  const prompts: string[] = []
  const complete = vi.fn(async (input: {
    messages: readonly { role: string; content: string }[]
  }) => {
    prompts.push(JSON.stringify(input.messages))
    const step = steps.shift() ?? { value: successfulOutputPlaceholder(), useFixtureCitations: true }
    if (step.error) throw step.error
    const value = step.useFixtureCitations
      ? { ...(step.value as Record<string, unknown>), citations: knowledgeVersionIds }
      : step.value
    return { value, usage: { inputTokens: 21, outputTokens: 8 } }
  })
  return {
    llm: { completeStructured: complete } as unknown as LlmProvider,
    complete,
    prompts,
  }
}

function successfulOutputPlaceholder() {
  return { body: successfulBody(), citations: [] as string[] }
}

function successfulBody(): string {
  return `${OUTPUT_SENTINEL} Verified performance is 20% and the product reduces rework. `
    + OLD_DISCLAIMER_SENTINEL
}

async function readRecoveryState(
  admin: DatabaseClient,
  tenantId: string,
  jobId: string,
  productId: string,
) {
  const [
    job,
    outbox,
    generations,
    assets,
    assetVersions,
    acceptedAudits,
    generatedAudits,
    events,
    assetEvents,
    attempts,
    deadLetters,
    ledger,
    quotaBucket,
  ] = await Promise.all([
    admin.backgroundJob.findUniqueOrThrow({ where: { id: jobId } }),
    admin.outboxEvent.findFirstOrThrow({ where: { tenantId, backgroundJobId: jobId } }),
    admin.generationRecord.findMany({
      where: {
        tenantId,
        OR: [
          { backgroundJobId: jobId },
          { backgroundJob: { businessKey: { startsWith: 'generation-recovery:' } } },
        ],
      },
      include: {
        backgroundJob: { select: { id: true, type: true, businessKey: true, generation: true } },
        inputs: {
          orderBy: { ordinal: 'asc' },
          include: {
            knowledgeVersion: {
              include: {
                entry: { select: { id: true, productId: true, dimension: true } },
                evidence: { orderBy: { id: 'asc' } },
              },
            },
          },
        },
        assetVersion: true,
      },
    }),
    admin.contentAsset.findMany({
      where: { tenantId, productId },
      orderBy: { id: 'asc' },
    }),
    admin.contentAssetVersion.findMany({
      where: { tenantId, asset: { productId } },
      orderBy: [{ assetId: 'asc' }, { versionNumber: 'asc' }],
    }),
    admin.auditEvent.findMany({
      where: { tenantId, action: 'CONTENT_GENERATION_ACCEPTED' },
      orderBy: { occurredAt: 'asc' },
    }),
    admin.auditEvent.findMany({
      where: { tenantId, action: 'CONTENT_ASSET_GENERATED' },
      orderBy: { occurredAt: 'asc' },
    }),
    admin.systemEvent.findMany({
      where: { tenantId },
      orderBy: [{ occurredAt: 'asc' }, { streamId: 'asc' }],
    }),
    admin.systemEvent.findMany({
      where: { tenantId, name: { in: ['asset.created', 'asset.updated'] } },
      orderBy: { streamId: 'asc' },
    }),
    admin.jobAttempt.findMany({
      where: { tenantId, backgroundJobId: jobId },
      orderBy: { attemptNumber: 'asc' },
    }),
    admin.deadLetterEntry.findMany({
      where: { tenantId, backgroundJobId: jobId },
      orderBy: { createdAt: 'asc' },
    }),
    admin.usageLedger.findMany({
      where: { tenantId, operationKey: { startsWith: `job:${jobId}:g0:` } },
      orderBy: { createdAt: 'asc' },
    }),
    admin.quotaBucket.findUniqueOrThrow({
      where: { tenantId_entitlementKey_periodKey: {
        tenantId,
        entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
        periodKey: contentGenerationPeriodKey(),
      } },
    }),
  ])
  return {
    job,
    outbox,
    generations,
    assets,
    assetVersions,
    acceptedAudits,
    generatedAudits,
    events,
    assetEvents,
    attempts,
    deadLetters,
    ledger,
    quotaBucket,
  }
}

function waitForCompleted(worker: Worker<JobEnvelope>, jobId: string): Promise<Job<JobEnvelope>> {
  let cleanup = () => undefined
  const completion = new Promise<Job<JobEnvelope>>((resolve, reject) => {
    const onCompleted = (job: Job<JobEnvelope>) => {
      if (job.id !== jobId) return
      cleanup()
      resolve(job)
    }
    const onFailed = (job: Job<JobEnvelope> | undefined, error: Error) => {
      if (job?.id !== jobId) return
      cleanup()
      reject(error)
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    cleanup = () => {
      worker.off('completed', onCompleted)
      worker.off('failed', onFailed)
      worker.off('error', onError)
    }
    worker.on('completed', onCompleted)
    worker.on('failed', onFailed)
    worker.on('error', onError)
  })
  return withTimeout(
    completion,
    5_000,
    `Bull job ${jobId} was not acknowledged as completed`,
    cleanup,
  )
}

function waitForStalled(worker: Worker<JobEnvelope>, jobId: string): Promise<void> {
  let cleanup = () => undefined
  const stalled = new Promise<void>((resolve, reject) => {
    const onStalled = (stalledJobId: string) => {
      if (stalledJobId !== jobId) return
      cleanup()
      resolve()
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    cleanup = () => {
      worker.off('stalled', onStalled)
      worker.off('error', onError)
    }
    worker.on('stalled', onStalled)
    worker.on('error', onError)
  })
  return withTimeout(stalled, 5_000, `Bull job ${jobId} did not become stalled`, cleanup)
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  onTimeout: () => void = () => undefined,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout()
      reject(new Error(message))
    }, timeoutMs)
    void promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function runTransaction<T>(
  client: DatabaseClient,
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
    return callback(tx)
  })
}
