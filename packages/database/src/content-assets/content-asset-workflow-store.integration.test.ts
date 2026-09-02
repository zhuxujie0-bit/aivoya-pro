import { randomUUID } from 'node:crypto'

import {
  CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS,
  CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
  CONTENT_ASSET_WORKFLOW_VERSION,
  computeContentAssetWorkflowManifestFingerprint,
  type ContentAssetWorkflowArtifactKind,
  type ContentAssetWorkflowCheckpointStep,
  type ContentAssetWorkflowManifest,
} from '@aivoya/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createDatabaseClient,
  type PrismaClient,
  withTenantTransaction,
  type TenantTransactionContext,
} from '../index.js'
import { EventStore } from '../events/event-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'
import { getPostgres16Fixture } from '../testing/index.js'
import type { Prisma } from '../generated/prisma/client.js'
import {
  ContentAssetWorkflowStore,
  type AppendContentAssetWorkflowArtifactInput,
  type ContentAssetWorkflowProviderIdentity,
} from './content-asset-workflow-store.js'

const outboxConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  maxAttempts: 20,
  maxAgeMs: 86_400_000,
  maxDelayMs: 300_000,
}
const sha = (letter: string) => letter.repeat(64)

describe('content asset workflow PostgreSQL persistence', () => {
  let admin: PrismaClient
  let worker: PrismaClient
  const store = workflowStore()

  beforeAll(() => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
    worker = createDatabaseClient(getPostgres16Fixture().urls.worker)
  })

  afterAll(async () => {
    await admin?.$disconnect()
    await worker?.$disconnect()
  })

  it('creates once per tenant idempotency key and never exposes the run cross-tenant', async () => {
    const owner = await seedTenant('workflow-owner')
    const outsider = await seedTenant('workflow-outsider')
    const uploads = await seedUploads(owner, 2)
    const firstJobId = randomUUID()
    const first = await withTenantTransaction(owner, (tx) => store.createOrReplay(tx, {
      ...owner,
      jobId: firstJobId,
      correlationId: randomUUID(),
      idempotencyKey: 'asset-workflow-create-1',
      sourceUploadIds: uploads.map(({ id }) => id),
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))
    const replay = await withTenantTransaction({ ...owner, requestId: randomUUID() }, (tx) =>
      workflowStore().createOrReplay(tx, {
        ...owner,
        requestId: randomUUID(),
        jobId: randomUUID(),
        correlationId: randomUUID(),
        idempotencyKey: 'asset-workflow-create-1',
        sourceUploadIds: uploads.map(({ id }) => id),
        workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
        maxAttempts: 3,
      }))

    expect(first).toMatchObject({ replayed: false, jobId: firstJobId })
    expect(replay).toMatchObject({ replayed: true, jobId: firstJobId })
    const view = await withTenantTransaction(owner, (tx) => store.getView(tx, firstJobId))
    expect(view).toMatchObject({
      jobId: firstJobId,
      tenantId: owner.tenantId,
      status: 'ACCEPTED',
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      result: null,
    })
    expect(view.checkpoints.map(({ step, status }) => ({ step, status }))).toEqual(
      CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.map((step) => ({ step, status: 'PENDING' })),
    )
    expect(view.artifacts).toHaveLength(2)
    expect(view.artifacts.every(({ kind }) => kind === 'INPUT_IMAGE')).toBe(true)
    await expect(withTenantTransaction(owner, (tx) => store.getArtifact(tx, {
      tenantId: owner.tenantId,
      artifactId: view.artifacts[0]!.artifactId,
    }))).resolves.toMatchObject({
      artifactId: view.artifacts[0]!.artifactId,
      jobId: firstJobId,
      objectKey: view.artifacts[0]!.objectKey,
    })
    await expect(withTenantTransaction(outsider, (tx) => store.getArtifact(tx, {
      tenantId: outsider.tenantId,
      artifactId: view.artifacts[0]!.artifactId,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_ARTIFACT_NOT_FOUND' })
    await expect(withTenantTransaction(owner, (tx) => tx.contentAssetWorkflowArtifactSource.create({ data: {
      tenantId: owner.tenantId,
      artifactId: view.artifacts[0]!.artifactId,
      sourceArtifactId: view.artifacts[1]!.artifactId,
      role: 'DERIVED_FROM',
      sourceFingerprint: view.artifacts[1]!.contentFingerprint,
    } }))).rejects.toThrow(/permission denied/u)

    await expect(withTenantTransaction(owner, (tx) => store.createOrReplay(tx, {
      ...owner,
      jobId: randomUUID(),
      correlationId: randomUUID(),
      idempotencyKey: 'asset-workflow-create-1',
      sourceUploadIds: [uploads[0]!.id],
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_IDEMPOTENCY_CONFLICT' })
    const [duplicateShaUpload] = await seedUploads(owner, 1)
    await expect(withTenantTransaction(owner, (tx) => store.createOrReplay(tx, {
      ...owner,
      jobId: randomUUID(),
      correlationId: randomUUID(),
      idempotencyKey: 'asset-workflow-duplicate-sha',
      sourceUploadIds: [uploads[0]!.id, duplicateShaUpload!.id],
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_INPUT_INVALID' })
    const [genericUpload] = await seedUploads(owner, 1, 'GENERIC')
    await expect(withTenantTransaction(owner, (tx) => store.createOrReplay(tx, {
      ...owner,
      jobId: randomUUID(),
      correlationId: randomUUID(),
      idempotencyKey: 'asset-workflow-generic-upload',
      sourceUploadIds: [genericUpload!.id],
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_INPUT_INVALID' })
    const [signedUrlUpload] = await seedUploads(owner, 1, 'CONTENT_ASSET_WORKFLOW', () =>
      'https://cdn.example.test/input.png?token=secret')
    await expect(withTenantTransaction(owner, (tx) => store.createOrReplay(tx, {
      ...owner,
      jobId: randomUUID(),
      correlationId: randomUUID(),
      idempotencyKey: 'asset-workflow-signed-url',
      sourceUploadIds: [signedUrlUpload!.id],
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_INPUT_INVALID' })
    await expect(withTenantTransaction(outsider, (tx) => store.getView(tx, firstJobId)))
      .rejects.toMatchObject({ code: 'CONTENT_ASSET_WORKFLOW_NOT_FOUND' })

    const rows = await admin.backgroundJob.findMany({ where: { id: firstJobId } })
    expect(rows).toHaveLength(1)
    expect(await admin.outboxEvent.count({ where: { backgroundJobId: firstJobId } })).toBe(1)
    expect(await admin.systemEvent.count({ where: { aggregateId: firstJobId, name: 'job.accepted' } })).toBe(1)
  })

  it('freezes a derived evidence image as an upload-independent INPUT_IMAGE artifact', async () => {
    const owner = await seedTenant('workflow-derived-evidence')
    const jobId = randomUUID()
    const parseJobId = randomUUID()
    const assetSha256 = sha('a')
    const objectKey = `tenants/${owner.tenantId}/product-evidence/${parseJobId}/assets/${assetSha256}`

    await withTenantTransaction(owner, (tx) => store.createOrReplay(tx, {
      ...owner,
      jobId,
      correlationId: randomUUID(),
      idempotencyKey: 'asset-workflow-derived-evidence',
      sourceUploadIds: [],
      evidenceAssets: [{
        parseJobId,
        assetSha256,
        mimeType: 'image/png',
        byteSize: 128n,
        objectKey,
      }],
      generationRequest: { evidenceAssetSha256s: [assetSha256] },
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))

    const view = await withTenantTransaction(owner, (tx) => store.getView(tx, jobId))
    expect(view.artifacts).toEqual([
      expect.objectContaining({
        kind: 'INPUT_IMAGE',
        artifactKey: `input-evidence-image:${assetSha256}`,
        uploadId: null,
        sha256: assetSha256,
        mimeType: 'image/png',
        byteSize: '128',
        storageProvider: 's3',
        objectKey,
      }),
    ])
  })

  it('recovers durable checkpoints and blocks direct retry of an uncertain paid submission', async () => {
    const owner = await seedTenant('workflow-recovery')
    const [upload] = await seedUploads(owner, 1)
    const jobId = await createRunningJob(owner, [upload!.id])

    const evidence = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'EVIDENCE',
      inputFingerprint: sha('1'),
      provider: null,
    }))
    expect(evidence.disposition).toBe('STARTED')
    const completed = await withWorkerTenantTransaction(owner, (tx) => store.completeCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'EVIDENCE',
      expectedResourceVersion: evidence.checkpoint.resourceVersion,
      outputFingerprint: sha('2'),
    }))
    expect(completed.status).toBe('SUCCEEDED')

    const replay = await withWorkerTenantTransaction(owner, (tx) => workflowStore().startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'EVIDENCE',
      inputFingerprint: sha('1'),
      provider: null,
    }))
    expect(replay).toMatchObject({ disposition: 'SUCCEEDED', checkpoint: { outputFingerprint: sha('2') } })

    const image = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'IMAGE_GENERATION',
      inputFingerprint: sha('3'),
      provider: {
        providerId: 'openai',
        modelId: 'gpt-image-2',
        modelVersion: '2026-08-01',
        profileVersion: 'image-profile/1',
        templateVersion: null,
        promptFingerprint: sha('4'),
        providerRequestKeyHash: sha('5'),
      },
    }))
    const unknown = await withWorkerTenantTransaction(owner, (tx) => store.markSubmissionUnknown(tx, {
      ...execution(owner, jobId),
      step: 'IMAGE_GENERATION',
      expectedResourceVersion: image.checkpoint.resourceVersion,
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
    }))
    expect(unknown.status).toBe('SUBMISSION_UNKNOWN')
    await expect(withWorkerTenantTransaction(owner, (tx) => store.failCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'IMAGE_GENERATION',
      expectedResourceVersion: unknown.resourceVersion,
      failureCode: 'PROVIDER_NOT_RECOVERABLE',
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID' })
    await admin.backgroundJob.update({ where: { id: jobId }, data: { attemptCount: 2 } })

    await expect(withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'IMAGE_GENERATION',
      inputFingerprint: sha('3'),
      provider: {
        providerId: 'openai',
        modelId: 'gpt-image-2',
        modelVersion: '2026-08-01',
        profileVersion: 'image-profile/1',
        templateVersion: null,
        promptFingerprint: sha('4'),
        providerRequestKeyHash: sha('5'),
      },
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED' })

    const recovered = await withWorkerTenantTransaction(owner, (tx) => store.recordRecoveredProviderOperation(tx, {
      ...execution(owner, jobId, 2),
      step: 'IMAGE_GENERATION',
      expectedResourceVersion: unknown.resourceVersion,
      providerOperationId: 'provider-job-recovered-1',
    }))
    expect(recovered).toMatchObject({
      status: 'WAITING_PROVIDER',
      providerOperationId: 'provider-job-recovered-1',
      providerRequestKeyHash: sha('5'),
    })
    await expect(withWorkerTenantTransaction(owner, (tx) => workflowStore().getCheckpoint(tx, {
      tenantId: owner.tenantId,
      jobId,
      step: 'IMAGE_GENERATION',
    }))).resolves.toMatchObject({
      status: 'WAITING_PROVIDER',
      providerOperationId: 'provider-job-recovered-1',
    })

    const regional = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'REGIONAL_COPY_EN_US',
      inputFingerprint: sha('8'),
      provider: {
        providerId: 'openai',
        modelId: 'deepseek-v4-flash',
        modelVersion: '2026-08',
        profileVersion: 'regional-copy/1',
        templateVersion: null,
        promptFingerprint: sha('9'),
        providerRequestKeyHash: sha('a'),
      },
    }))
    await expect(withWorkerTenantTransaction(owner, (tx) => store.recordProviderOperation(tx, {
      ...execution(owner, jobId, 2),
      step: 'REGIONAL_COPY_EN_US',
      expectedResourceVersion: regional.checkpoint.resourceVersion,
      providerOperationId: 'provider-job-recovered-1',
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVIDER_OPERATION_CONFLICT' })
    const waiting = await withWorkerTenantTransaction(owner, (tx) => store.recordProviderOperation(tx, {
      ...execution(owner, jobId, 2),
      step: 'REGIONAL_COPY_EN_US',
      expectedResourceVersion: regional.checkpoint.resourceVersion,
      providerOperationId: 'provider-copy-1',
    }))
    expect(waiting.status).toBe('WAITING_PROVIDER')
    await expect(withWorkerTenantTransaction(owner, (tx) => store.completeCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'REGIONAL_COPY_EN_US',
      expectedResourceVersion: waiting.resourceVersion,
      outputFingerprint: sha('b'),
    }))).resolves.toMatchObject({ status: 'SUCCEEDED' })

    await expect(withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'BROCHURE_SPEC_EN_US',
      inputFingerprint: sha('d'),
      provider: {
        providerId: 'openai',
        modelId: 'deepseek-v4-flash',
        modelVersion: '2026-08',
        profileVersion: 'brochure-spec/1',
        templateVersion: 'light-a4/1',
        promptFingerprint: sha('e'),
        providerRequestKeyHash: sha('a'),
      },
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT' })

    const failedStep = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'BROCHURE_SPEC_ZH_CN',
      inputFingerprint: sha('c'),
      provider: null,
    }))
    await expect(withWorkerTenantTransaction(owner, (tx) => store.failCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'BROCHURE_SPEC_ZH_CN',
      expectedResourceVersion: failedStep.checkpoint.resourceVersion,
      failureCode: 'SPEC_INVALID',
    }))).resolves.toMatchObject({ status: 'FAILED', failureCode: 'SPEC_INVALID' })

    const copy = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'REGIONAL_COPY_ZH_CN',
      inputFingerprint: sha('6'),
      provider: null,
    }))
    await admin.backgroundJob.update({ where: { id: jobId }, data: { attemptCount: 3 } })
    await expect(withWorkerTenantTransaction(owner, (tx) => store.completeCheckpoint(tx, {
      ...execution(owner, jobId, 2),
      step: 'REGIONAL_COPY_ZH_CN',
      expectedResourceVersion: copy.checkpoint.resourceVersion,
      outputFingerprint: sha('7'),
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_EXECUTION_STALE' })
  })

  it('keeps an unrecoverable submission unknown for JobRunner-only terminal settlement', async () => {
    const owner = await seedTenant('workflow-unknown-terminal')
    const [upload] = await seedUploads(owner, 1)
    const jobId = await createRunningJob(owner, [upload!.id])
    const started = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'IMAGE_GENERATION',
      inputFingerprint: sha('1'),
      provider: {
        providerId: 'openai',
        modelId: 'gpt-image-2',
        modelVersion: '2026-08-01',
        profileVersion: 'image-profile/1',
        templateVersion: null,
        promptFingerprint: sha('2'),
        providerRequestKeyHash: sha('3'),
      },
    }))
    const unknown = await withWorkerTenantTransaction(owner, (tx) => store.markSubmissionUnknown(tx, {
      ...execution(owner, jobId),
      step: 'IMAGE_GENERATION',
      expectedResourceVersion: started.checkpoint.resourceVersion,
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
    }))
    await expect(admin.contentAssetWorkflowCheckpoint.update({
      where: { id: unknown.checkpointId },
      data: {
        status: 'FAILED',
        failureCode: 'PROVIDER_NOT_RECOVERABLE',
        finishedAt: new Date(),
        resourceVersion: { increment: 1 },
      },
    })).rejects.toThrow(/uncertain provider submission requires recovery/u)

    await expect(withTenantTransaction(owner, (tx) => store.getView(tx, jobId))).resolves.toMatchObject({
      status: 'RUNNING',
      errorCode: null,
      checkpoints: expect.arrayContaining([
        expect.objectContaining({
          step: 'IMAGE_GENERATION',
          status: 'SUBMISSION_UNKNOWN',
          providerRequestKeyHash: sha('3'),
        }),
      ]),
    })
    await expect(withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'IMAGE_GENERATION',
      inputFingerprint: sha('1'),
      provider: {
        providerId: 'openai',
        modelId: 'gpt-image-2',
        modelVersion: '2026-08-01',
        profileVersion: 'image-profile/1',
        templateVersion: null,
        promptFingerprint: sha('2'),
        providerRequestKeyHash: sha('3'),
      },
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED' })
    expect(await admin.deadLetterEntry.count({ where: { backgroundJobId: jobId } })).toBe(0)
    expect(await admin.systemEvent.count({ where: { aggregateId: jobId, name: 'job.failed' } })).toBe(0)
  })

  it('holds the exact BackgroundJob execution fence and rejects checkpoint-attempt drift', async () => {
    const owner = await seedTenant('workflow-fence')
    const [upload] = await seedUploads(owner, 1)
    const jobId = await createRunningJob(owner, [upload!.id])
    const started = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'EVIDENCE',
      inputFingerprint: sha('1'),
      provider: null,
    }))

    const mutationStarted = deferred<void>()
    const releaseMutation = deferred<void>()
    const mutation = admin.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM background_jobs WHERE id = ${jobId}::uuid FOR UPDATE`
      await tx.backgroundJob.update({ where: { id: jobId }, data: { attemptCount: 2 } })
      mutationStarted.resolve()
      await releaseMutation.promise
    })
    await mutationStarted.promise

    const completion = withWorkerTenantTransaction(owner, (tx) => store.completeCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'EVIDENCE',
      expectedResourceVersion: started.checkpoint.resourceVersion,
      outputFingerprint: sha('2'),
    })).then(
      (value) => ({ status: 'resolved' as const, value }),
      (error: unknown) => ({ status: 'rejected' as const, error }),
    )
    await Promise.race([completion, delay(100)])
    releaseMutation.resolve()
    await mutation
    const outcome = await completion
    expect(outcome.status).toBe('rejected')
    if (outcome.status === 'rejected') {
      expect(outcome.error).toMatchObject({ code: 'CONTENT_ASSET_EXECUTION_STALE' })
    }
    await expect(withWorkerTenantTransaction(owner, (tx) => store.getCheckpoint(tx, {
      tenantId: owner.tenantId,
      jobId,
      step: 'EVIDENCE',
    }))).resolves.toMatchObject({ status: 'RUNNING', attemptNumber: 1 })

    await expect(withWorkerTenantTransaction(owner, (tx) => store.appendArtifact(tx, {
      ...execution(owner, jobId, 2),
      artifactId: randomUUID(),
      artifactKey: 'stale-profile',
      kind: 'PRODUCT_PROFILE',
      locale: null,
      checkpointStep: 'EVIDENCE',
      schemaVersion: 'content-asset-product-profile/1',
      artifactVersion: '1',
      contentFingerprint: sha('3'),
      sha256: sha('4'),
      filename: 'stale-profile.json',
      mimeType: 'application/json',
      byteSize: 128n,
      storageProvider: 's3',
      objectKey: `content-assets/${jobId}/stale-profile.json`,
      uploadId: null,
      providerId: null,
      modelId: null,
      modelVersion: null,
      profileVersion: null,
      templateVersion: null,
      promptFingerprint: null,
      sources: [],
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_EXECUTION_STALE' })
  })

  it('replays concurrent artifact appends without querying an aborted transaction', async () => {
    const owner = await seedTenant('workflow-artifact-race')
    const [upload] = await seedUploads(owner, 1)
    const jobId = await createRunningJob(owner, [upload!.id])
    const inputArtifact = (await withTenantTransaction(owner, (tx) => store.getView(tx, jobId))).artifacts[0]!
    await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
      ...execution(owner, jobId),
      step: 'EVIDENCE',
      inputFingerprint: sha('1'),
      provider: null,
    }))
    const draft = {
      ...execution(owner, jobId),
      artifactKey: 'concurrent-profile',
      kind: 'PRODUCT_PROFILE' as const,
      locale: null,
      checkpointStep: 'EVIDENCE' as const,
      schemaVersion: 'content-asset-product-profile/1',
      artifactVersion: '1',
      contentFingerprint: sha('2'),
      sha256: sha('3'),
      filename: 'profile.json',
      mimeType: 'application/json',
      byteSize: 128n,
      storageProvider: 's3',
      objectKey: `content-assets/${jobId}/profile.json`,
      uploadId: null,
      providerId: null,
      modelId: null,
      modelVersion: null,
      profileVersion: null,
      templateVersion: null,
      promptFingerprint: null,
      sources: [{
        sourceArtifactId: inputArtifact.artifactId,
        role: 'EVIDENCE' as const,
        sourceFingerprint: inputArtifact.contentFingerprint,
      }],
    }
    const [first, second] = await Promise.all([
      withWorkerTenantTransaction(owner, (tx) => store.appendArtifact(tx, {
        ...draft,
        artifactId: randomUUID(),
      })),
      withWorkerTenantTransaction(owner, (tx) => store.appendArtifact(tx, {
        ...draft,
        artifactId: randomUUID(),
      })),
    ])
    expect(second.artifactId).toBe(first.artifactId)
    expect(await admin.contentAssetWorkflowArtifact.count({
      where: { workflowRunId: jobId, artifactKey: 'concurrent-profile', artifactVersion: '1' },
    })).toBe(1)
    await expect(admin.contentAssetWorkflowArtifact.findUniqueOrThrow({
      where: { id: first.artifactId },
      select: { sourcesSealedAt: true },
    })).resolves.toMatchObject({ sourcesSealedAt: expect.any(Date) })
  })

  it('keeps artifact provenance immutable and succeeds only with a fingerprint-closed manifest', async () => {
    const owner = await seedTenant('workflow-manifest')
    const [upload] = await seedUploads(owner, 1)
    const jobId = await createRunningJob(owner, [upload!.id])
    const initialView = await withTenantTransaction(owner, (tx) => store.getView(tx, jobId))
    const inputArtifact = initialView.artifacts[0]!
    const artifacts: Record<string, Awaited<ReturnType<typeof appendArtifact>>> = {}

    await runStep(owner, jobId, 'EVIDENCE', sha('1'), async () => {
      artifacts.evidence = await appendArtifact(owner, jobId, {
        artifactId: randomUUID(), artifactKey: 'evidence-bundle', kind: 'EVIDENCE_BUNDLE', locale: null,
        checkpointStep: 'EVIDENCE', contentFingerprint: sha('1'), sha256: sha('a'),
        providerId: 'openai', modelId: 'vision-model', modelVersion: '2026-08-01',
        profileVersion: 'vision-profile/1', promptFingerprint: sha('f'),
        sources: [{ sourceArtifactId: inputArtifact.artifactId, role: 'INPUT', sourceFingerprint: inputArtifact.contentFingerprint }],
      })
      artifacts.profile = await appendArtifact(owner, jobId, {
        artifactId: randomUUID(), artifactKey: 'product-profile', kind: 'PRODUCT_PROFILE', locale: null,
        checkpointStep: 'EVIDENCE', contentFingerprint: sha('2'), sha256: sha('b'),
        sources: [{ sourceArtifactId: artifacts.evidence.artifactId, role: 'EVIDENCE', sourceFingerprint: artifacts.evidence.contentFingerprint }],
      })
    }, {
      providerId: 'openai', modelId: 'vision-model', modelVersion: '2026-08-01',
      profileVersion: 'vision-profile/1', templateVersion: null,
      promptFingerprint: sha('f'), providerRequestKeyHash: sha('1'),
    })
    await runStep(owner, jobId, 'IMAGE_GENERATION', sha('2'), async () => {
      artifacts.image = await appendArtifact(owner, jobId, {
        artifactId: randomUUID(), artifactKey: 'generated-image', kind: 'GENERATED_IMAGE', locale: null,
        checkpointStep: 'IMAGE_GENERATION', contentFingerprint: sha('3'), sha256: sha('c'),
        providerId: 'openai', modelId: 'gpt-image-2', modelVersion: '2026-08-01',
        profileVersion: 'image-profile/1', promptFingerprint: sha('d'),
        sources: [
          { sourceArtifactId: inputArtifact.artifactId, role: 'INPUT', sourceFingerprint: inputArtifact.contentFingerprint },
          { sourceArtifactId: artifacts.profile.artifactId, role: 'EVIDENCE', sourceFingerprint: artifacts.profile.contentFingerprint },
        ],
      })
    }, {
      providerId: 'openai', modelId: 'gpt-image-2', modelVersion: '2026-08-01',
      profileVersion: 'image-profile/1', templateVersion: null,
      promptFingerprint: sha('d'), providerRequestKeyHash: sha('2'),
    })

    for (const locale of ['zh-CN', 'en-US'] as const) {
      const suffix = locale === 'zh-CN' ? 'zh' : 'en'
      const copyStep = locale === 'zh-CN' ? 'REGIONAL_COPY_ZH_CN' : 'REGIONAL_COPY_EN_US'
      const specStep = locale === 'zh-CN' ? 'BROCHURE_SPEC_ZH_CN' : 'BROCHURE_SPEC_EN_US'
      const htmlStep = locale === 'zh-CN' ? 'HTML_ZH_CN' : 'HTML_EN_US'
      const pdfStep = locale === 'zh-CN' ? 'PDF_ZH_CN' : 'PDF_EN_US'
      await runStep(owner, jobId, copyStep, sha(locale === 'zh-CN' ? '3' : '4'), async () => {
        artifacts[`copy-${suffix}`] = await appendArtifact(owner, jobId, {
          artifactId: randomUUID(), artifactKey: `copy-${suffix}`, kind: 'REGIONAL_COPY', locale,
          checkpointStep: copyStep, contentFingerprint: sha(locale === 'zh-CN' ? '4' : '5'), sha256: sha('a'),
          providerId: 'deepseek', modelId: 'deepseek-v4-flash', modelVersion: '2026-08',
          profileVersion: 'regional-copy/1', promptFingerprint: sha('e'),
          sources: [{ sourceArtifactId: artifacts.profile.artifactId, role: 'EVIDENCE', sourceFingerprint: artifacts.profile.contentFingerprint }],
        })
      }, {
        providerId: 'deepseek', modelId: 'deepseek-v4-flash', modelVersion: '2026-08',
        profileVersion: 'regional-copy/1', templateVersion: null,
        promptFingerprint: sha('e'), providerRequestKeyHash: sha(locale === 'zh-CN' ? '3' : '4'),
      })
      await runStep(owner, jobId, specStep, sha(locale === 'zh-CN' ? '5' : '6'), async () => {
        artifacts[`spec-${suffix}`] = await appendArtifact(owner, jobId, {
          artifactId: randomUUID(), artifactKey: `spec-${suffix}`, kind: 'BROCHURE_SPEC', locale,
          checkpointStep: specStep, contentFingerprint: sha(locale === 'zh-CN' ? '6' : '7'), sha256: sha('b'),
          profileVersion: 'brochure-spec/1', templateVersion: 'light-a4/1',
          sources: [
            { sourceArtifactId: artifacts[`copy-${suffix}`].artifactId, role: 'DERIVED_FROM', sourceFingerprint: artifacts[`copy-${suffix}`].contentFingerprint },
            { sourceArtifactId: artifacts.image.artifactId, role: 'DERIVED_FROM', sourceFingerprint: artifacts.image.contentFingerprint },
          ],
        })
      })
      await runStep(owner, jobId, htmlStep, sha(locale === 'zh-CN' ? '7' : '8'), async () => {
        artifacts[`html-${suffix}`] = await appendArtifact(owner, jobId, {
          artifactId: randomUUID(), artifactKey: `html-${suffix}`, kind: 'HTML', locale,
          checkpointStep: htmlStep, contentFingerprint: sha(locale === 'zh-CN' ? '8' : '9'), sha256: sha('c'),
          templateVersion: 'light-a4/1',
          sources: [
            { sourceArtifactId: artifacts[`spec-${suffix}`].artifactId, role: 'RENDERED_FROM', sourceFingerprint: artifacts[`spec-${suffix}`].contentFingerprint },
            { sourceArtifactId: artifacts.image.artifactId, role: 'RENDERED_FROM', sourceFingerprint: artifacts.image.contentFingerprint },
          ],
        })
      })
      await runStep(owner, jobId, pdfStep, sha(locale === 'zh-CN' ? '9' : 'a'), async () => {
        artifacts[`pdf-${suffix}`] = await appendArtifact(owner, jobId, {
          artifactId: randomUUID(), artifactKey: `pdf-${suffix}`, kind: 'PDF', locale,
          checkpointStep: pdfStep, contentFingerprint: sha(locale === 'zh-CN' ? 'a' : 'b'), sha256: sha('d'),
          templateVersion: 'light-a4/1', mimeType: 'application/pdf', filename: `brochure-${locale}.pdf`,
          sources: [{ sourceArtifactId: artifacts[`html-${suffix}`].artifactId, role: 'RENDERED_FROM', sourceFingerprint: artifacts[`html-${suffix}`].contentFingerprint }],
        })
      })
    }

    const manifest = buildManifest(jobId, initialView.inputFingerprint, artifacts)
    await runStep(owner, jobId, 'MANIFEST', manifest.manifestFingerprint, async () => {
      artifacts.manifest = await appendArtifact(owner, jobId, {
        artifactId: randomUUID(), artifactKey: 'manifest', kind: 'MANIFEST', locale: null,
        checkpointStep: 'MANIFEST', contentFingerprint: manifest.manifestFingerprint, sha256: sha('e'),
        sources: manifest.artifacts.map(({ artifactId, contentFingerprint }) => ({
          sourceArtifactId: artifactId,
          role: 'DERIVED_FROM' as const,
          sourceFingerprint: contentFingerprint,
        })),
      })
    })

    const result = await withWorkerTenantTransaction(owner, (tx) => store.buildSuccessResult(tx, {
      tenantId: owner.tenantId,
      jobId,
      manifest,
    }))
    expect(result).toEqual({
      manifestArtifactId: artifacts.manifest.artifactId,
      manifestFingerprint: manifest.manifestFingerprint,
      generatedImageArtifactId: artifacts.image.artifactId,
      pdfArtifacts: [
        { locale: 'zh-CN', artifactId: artifacts['pdf-zh'].artifactId, contentFingerprint: artifacts['pdf-zh'].contentFingerprint },
        { locale: 'en-US', artifactId: artifacts['pdf-en'].artifactId, contentFingerprint: artifacts['pdf-en'].contentFingerprint },
      ],
    })

    const driftedUnsigned = {
      ...manifest,
      artifacts: manifest.artifacts.map((entry) => entry.kind === 'HTML' && entry.locale === 'en-US'
        ? { ...entry, contentFingerprint: sha('f') }
        : entry),
    }
    const drifted = {
      ...driftedUnsigned,
      manifestFingerprint: computeContentAssetWorkflowManifestFingerprint(driftedUnsigned),
    }
    await expect(withWorkerTenantTransaction(owner, (tx) => store.buildSuccessResult(tx, {
      tenantId: owner.tenantId,
      jobId,
      manifest: drifted,
    }))).rejects.toThrow(/MANIFEST_ARTIFACT_FINGERPRINT_MISMATCH/u)

    await admin.$executeRawUnsafe(
      'ALTER TABLE content_asset_workflow_checkpoints DISABLE TRIGGER content_asset_workflow_checkpoints_guard',
    )
    try {
      await admin.contentAssetWorkflowCheckpoint.update({
        where: { tenantId_workflowRunId_step: {
          tenantId: owner.tenantId,
          workflowRunId: jobId,
          step: 'IMAGE_GENERATION',
        } },
        data: { modelVersion: 'mismatched-model-version', resourceVersion: { increment: 1 } },
      })
    } finally {
      await admin.$executeRawUnsafe(
        'ALTER TABLE content_asset_workflow_checkpoints ENABLE TRIGGER content_asset_workflow_checkpoints_guard',
      )
    }
    await expect(withWorkerTenantTransaction(owner, (tx) => store.buildSuccessResult(tx, {
      tenantId: owner.tenantId,
      jobId,
      manifest,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVENANCE_INVALID' })

    await expect(admin.contentAssetWorkflowArtifact.update({
      where: { id: artifacts.image.artifactId },
      data: { modelId: 'mutated-model' },
    })).rejects.toThrow(/append-only/u)
    await expect(withWorkerTenantTransaction(owner, (tx) => tx.contentAssetWorkflowArtifactSource.create({ data: {
      tenantId: owner.tenantId,
      artifactId: artifacts.image.artifactId,
      sourceArtifactId: artifacts.profile.artifactId,
      role: 'DERIVED_FROM',
      sourceFingerprint: artifacts.profile.contentFingerprint,
    } }))).rejects.toThrow(/artifact sources are closed/u)
    await expect(withWorkerTenantTransaction(owner, (tx) => store.appendArtifact(tx, {
      ...execution(owner, jobId),
      artifactId: artifacts.image.artifactId,
      artifactKey: 'generated-image',
      kind: 'GENERATED_IMAGE',
      locale: null,
      checkpointStep: 'IMAGE_GENERATION',
      schemaVersion: 'content-asset-generated-image/1',
      artifactVersion: '1',
      contentFingerprint: sha('f'),
      sha256: sha('c'),
      filename: 'generated-image.bin',
      mimeType: 'application/octet-stream',
      byteSize: 128n,
      storageProvider: 's3',
      objectKey: `content-assets/${jobId}/generated-image`,
      uploadId: null,
      providerId: 'openai',
      modelId: 'gpt-image-2',
      modelVersion: '2026-08-01',
      profileVersion: 'image-profile/1',
      templateVersion: null,
      promptFingerprint: sha('d'),
      sources: [],
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_ARTIFACT_CONFLICT' })
  })

  it('rejects a complete artifact inventory whose provenance graph is empty', async () => {
    const owner = await seedTenant('workflow-empty-provenance')
    const [upload] = await seedUploads(owner, 1)
    const jobId = await createRunningJob(owner, [upload!.id])
    const initialView = await withTenantTransaction(owner, (tx) => store.getView(tx, jobId))
    const artifacts: Record<string, Awaited<ReturnType<typeof appendArtifact>>> = {}

    const persistStep = async (
      step: ContentAssetWorkflowCheckpointStep,
      drafts: readonly (Pick<AppendContentAssetWorkflowArtifactInput,
        'artifactKey' | 'kind' | 'locale' | 'checkpointStep' | 'contentFingerprint' | 'sha256'>
        & Partial<AppendContentAssetWorkflowArtifactInput>)[],
    ) => {
      const started = await withWorkerTenantTransaction(owner, (tx) => store.startCheckpoint(tx, {
        ...execution(owner, jobId),
        step,
        inputFingerprint: sha(step.length.toString(16).slice(-1)),
        provider: null,
      }))
      for (const draft of drafts) {
        artifacts[draft.artifactKey] = await appendArtifact(owner, jobId, {
          artifactId: randomUUID(),
          sources: [],
          ...draft,
        })
      }
      await withWorkerTenantTransaction(owner, (tx) => store.completeCheckpoint(tx, {
        ...execution(owner, jobId),
        step,
        expectedResourceVersion: started.checkpoint.resourceVersion,
        outputFingerprint: sha('f'),
      }))
    }

    await persistStep('EVIDENCE', [
      {
        artifactKey: 'evidence', kind: 'EVIDENCE_BUNDLE', locale: null, checkpointStep: 'EVIDENCE',
        contentFingerprint: sha('1'), sha256: sha('1'), providerId: 'openai', modelId: 'vision-model',
        modelVersion: '2026-08-01', profileVersion: 'vision-profile/1', promptFingerprint: sha('1'),
      },
      {
        artifactKey: 'profile', kind: 'PRODUCT_PROFILE', locale: null, checkpointStep: 'EVIDENCE',
        contentFingerprint: sha('2'), sha256: sha('2'),
      },
    ])
    await persistStep('IMAGE_GENERATION', [{
      artifactKey: 'image', kind: 'GENERATED_IMAGE', locale: null, checkpointStep: 'IMAGE_GENERATION',
      contentFingerprint: sha('3'), sha256: sha('3'), providerId: 'openai', modelId: 'gpt-image-2',
      modelVersion: '2026-08-01', profileVersion: 'image-profile/1', promptFingerprint: sha('3'),
    }])
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const suffix = locale === 'zh-CN' ? 'zh' : 'en'
      const copyStep = locale === 'zh-CN' ? 'REGIONAL_COPY_ZH_CN' : 'REGIONAL_COPY_EN_US'
      const specStep = locale === 'zh-CN' ? 'BROCHURE_SPEC_ZH_CN' : 'BROCHURE_SPEC_EN_US'
      const htmlStep = locale === 'zh-CN' ? 'HTML_ZH_CN' : 'HTML_EN_US'
      const pdfStep = locale === 'zh-CN' ? 'PDF_ZH_CN' : 'PDF_EN_US'
      await persistStep(copyStep, [{
        artifactKey: `copy-${suffix}`, kind: 'REGIONAL_COPY', locale, checkpointStep: copyStep,
        contentFingerprint: sha(locale === 'zh-CN' ? '4' : '5'), sha256: sha('4'),
        providerId: 'openai', modelId: 'copy-model', modelVersion: '2026-08-01',
        profileVersion: 'copy-profile/1', promptFingerprint: sha('4'),
      }])
      await persistStep(specStep, [{
        artifactKey: `spec-${suffix}`, kind: 'BROCHURE_SPEC', locale, checkpointStep: specStep,
        contentFingerprint: sha(locale === 'zh-CN' ? '6' : '7'), sha256: sha('6'),
        templateVersion: 'light-a4/1',
      }])
      await persistStep(htmlStep, [{
        artifactKey: `html-${suffix}`, kind: 'HTML', locale, checkpointStep: htmlStep,
        contentFingerprint: sha(locale === 'zh-CN' ? '8' : '9'), sha256: sha('8'),
        templateVersion: 'light-a4/1',
      }])
      await persistStep(pdfStep, [{
        artifactKey: `pdf-${suffix}`, kind: 'PDF', locale, checkpointStep: pdfStep,
        contentFingerprint: sha(locale === 'zh-CN' ? 'a' : 'b'), sha256: sha('a'),
        templateVersion: 'light-a4/1', mimeType: 'application/pdf', filename: `brochure-${locale}.pdf`,
      }])
    }
    const keyed = {
      image: artifacts.image,
      'spec-zh': artifacts['spec-zh'],
      'spec-en': artifacts['spec-en'],
      'html-zh': artifacts['html-zh'],
      'html-en': artifacts['html-en'],
      'pdf-zh': artifacts['pdf-zh'],
      'pdf-en': artifacts['pdf-en'],
    }
    const manifest = buildManifest(jobId, initialView.inputFingerprint, keyed)
    await persistStep('MANIFEST', [{
      artifactKey: 'manifest', kind: 'MANIFEST', locale: null, checkpointStep: 'MANIFEST',
      contentFingerprint: manifest.manifestFingerprint, sha256: sha('c'),
      sources: manifest.artifacts.map(({ artifactId, contentFingerprint }) => ({
        sourceArtifactId: artifactId,
        role: 'DERIVED_FROM' as const,
        sourceFingerprint: contentFingerprint,
      })),
    }])

    await expect(withWorkerTenantTransaction(owner, (tx) => store.buildSuccessResult(tx, {
      tenantId: owner.tenantId,
      jobId,
      manifest,
    }))).rejects.toMatchObject({ code: 'CONTENT_ASSET_PROVENANCE_INVALID' })
  })

  function workflowStore() {
    return new ContentAssetWorkflowStore(new OutboxStore(outboxConfig), new EventStore())
  }

  async function withWorkerTenantTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return worker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }

  async function seedTenant(label: string): Promise<TenantTransactionContext> {
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: { emailNormalized: `${label}-${suffix}@aivoya.local`, displayName: label },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `${label}-${suffix}`, name: label, createdById: actor.id },
    })
    return { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() }
  }

  async function seedUploads(
    context: TenantTransactionContext,
    count: number,
    purpose: 'GENERIC' | 'CONTENT_ASSET_WORKFLOW' = 'CONTENT_ASSET_WORKFLOW',
    objectKey: (index: number) => string = () => `content-asset-input/${randomUUID()}.png`,
  ) {
    return Promise.all(Array.from({ length: count }, (_, index) => admin.fileUpload.create({ data: {
      tenantId: context.tenantId,
      purpose,
      providerKey: 's3',
      providerUploadId: `content-asset-${randomUUID()}`,
      objectKey: objectKey(index),
      originalName: `input-${index}.png`,
      declaredMimeType: 'image/png',
      declaredSize: 128n,
      declaredSha256: sha((index + 1).toString(16)),
      detectedMimeType: 'image/png',
      verifiedSize: 128n,
      sha256: sha((index + 1).toString(16)),
      status: 'COMPLETED',
      partSize: 128n,
      partCount: 1,
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      completedAt: new Date(),
      createdById: context.actorId,
    } })))
  }

  async function createRunningJob(context: TenantTransactionContext, sourceUploadIds: string[]): Promise<string> {
    const jobId = randomUUID()
    await withTenantTransaction(context, (tx) => store.createOrReplay(tx, {
      ...context,
      jobId,
      correlationId: randomUUID(),
      idempotencyKey: `workflow-${randomUUID()}`,
      sourceUploadIds,
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))
    await admin.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', attemptCount: 1, startedAt: new Date(), heartbeatAt: new Date() },
    })
    return jobId
  }

  function execution(context: TenantTransactionContext, jobId: string, attemptNumber = 1) {
    return {
      tenantId: context.tenantId,
      jobId,
      jobGeneration: 0,
      attemptNumber,
    } as const
  }

  async function runStep(
    context: TenantTransactionContext,
    jobId: string,
    step: ContentAssetWorkflowCheckpointStep,
    outputFingerprint: string,
    produce: () => Promise<void>,
    provider: ContentAssetWorkflowProviderIdentity | null = null,
  ): Promise<void> {
    const started = await withWorkerTenantTransaction(context, (tx) => store.startCheckpoint(tx, {
      ...execution(context, jobId),
      step,
      inputFingerprint: sha(step.length.toString(16).slice(-1)),
      provider,
    }))
    await produce()
    await withWorkerTenantTransaction(context, (tx) => store.completeCheckpoint(tx, {
      ...execution(context, jobId),
      step,
      expectedResourceVersion: started.checkpoint.resourceVersion,
      outputFingerprint,
    }))
  }

  async function appendArtifact(
    context: TenantTransactionContext,
    jobId: string,
    input: Pick<AppendContentAssetWorkflowArtifactInput,
      'artifactId' | 'artifactKey' | 'kind' | 'locale' | 'checkpointStep' | 'contentFingerprint' | 'sha256' | 'sources'>
      & Partial<AppendContentAssetWorkflowArtifactInput>,
  ) {
    return withWorkerTenantTransaction(context, (tx) => store.appendArtifact(tx, {
      ...execution(context, jobId),
      schemaVersion: `content-asset-${input.kind.toLowerCase()}/1`,
      artifactVersion: '1',
      filename: `${input.artifactKey}.bin`,
      mimeType: 'application/octet-stream',
      byteSize: 128n,
      storageProvider: 's3',
      objectKey: `content-assets/${jobId}/${input.artifactKey}`,
      uploadId: null,
      providerId: null,
      modelId: null,
      modelVersion: null,
      profileVersion: null,
      templateVersion: null,
      promptFingerprint: null,
      ...input,
    }))
  }

  function buildManifest(
    jobId: string,
    inputFingerprint: string,
    artifacts: Record<string, Awaited<ReturnType<typeof appendArtifact>>>,
  ): ContentAssetWorkflowManifest {
    const unsigned = {
      schemaVersion: CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
      jobId,
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      inputFingerprint,
      artifacts: [
        entry(artifacts.image),
        entry(artifacts['spec-zh']),
        entry(artifacts['spec-en']),
        entry(artifacts['html-zh']),
        entry(artifacts['html-en']),
        entry(artifacts['pdf-zh']),
        entry(artifacts['pdf-en']),
      ],
    }
    return {
      ...unsigned,
      manifestFingerprint: computeContentAssetWorkflowManifestFingerprint(unsigned),
    } as ContentAssetWorkflowManifest
  }

  function entry(artifact: {
    artifactId: string
    kind: ContentAssetWorkflowArtifactKind
    locale: 'zh-CN' | 'en-US' | null
    contentFingerprint: string
  }) {
    return {
      artifactId: artifact.artifactId,
      kind: artifact.kind as 'GENERATED_IMAGE' | 'BROCHURE_SPEC' | 'HTML' | 'PDF',
      locale: artifact.locale,
      contentFingerprint: artifact.contentFingerprint,
    }
  }

  function deferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void
    const promise = new Promise<T>((resolvePromise) => {
      resolve = resolvePromise
    })
    return { promise, resolve }
  }

  function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
  }
})
