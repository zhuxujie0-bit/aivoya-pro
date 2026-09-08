import { createHash, randomUUID } from 'node:crypto'

import { loadNodeConfig } from '@aivoya/config'
import {
  CONTENT_ASSET_WORKFLOW_VERSION,
  type ContentAssetRegionalCopy,
  type ContentAssetStageOneReview,
  type ContentAssetWorkflowArtifact,
  type UploadView,
} from '@aivoya/contracts'
import {
  ContentAssetWorkflowStore,
  createDatabaseClient,
  EventStore,
  OutboxStore,
  Prisma,
  withTenantTransaction,
  type PrismaClient,
  type TenantTransactionContext,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'

import { createContentAssetPersistence } from '../runtime/persistence.js'
import {
  createContentAssetPipeline,
  createExistingUploadAdmissionPort,
  type ContentAssetImageGenerationRequest,
  type ContentAssetPaidProviderPort,
  type ContentAssetPipelineDependencies,
  type ContentAssetPipelineInput,
  type ContentAssetProviderIdentity,
  type ContentAssetRegionalCopyInput,
  type ContentAssetVisionRequest,
  type ContentAssetWorkflowExecution,
} from './index.js'

// This suite reproduces the reported live defect end to end: generating a second brochure-type
// asset (e.g. PRODUCT_MANUAL after POSTER) for the *same product* used to fail permanently, because
// the second run's REGIONAL_COPY step computes the identical deterministic provider-request-key hash
// as the first run's already-SUCCEEDED REGIONAL_COPY checkpoint, colliding on the real Postgres
// unique index cawc_provider_request_key (tenant_id, provider_id, provider_request_key_hash). A unit
// test with a mocked store cannot catch this — the constraint lives in the database — so this suite
// runs the full pipeline twice against the real Postgres fixture, exactly as two separate content-asset
// workflow runs sharing the same source product photos, and asserts both reach SUCCEEDED.

const sha = (letter: string) => letter.repeat(64)
// The evidence bundle schema rejects duplicate source sha256 values within one bundle, so each
// fixture evidence source needs its own distinct hash. Deriving it from the sourceId itself keeps
// it stable across both runs (same uploads => same sourceIds => same derived hashes), which matters
// because this suite deliberately makes REGIONAL_COPY's input collide cross-run.
const sourceSha = (sourceId: string) => createHash('sha256').update(sourceId).digest('hex')
const evidenceId = `visual:${sha('a')}`
const outboxConfig = {
  batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000,
}

describe('content asset pipeline against real Postgres (cross-run provider-request reuse)', () => {
  let admin: PrismaClient
  // The content_asset_workflow_runs row and its initial PENDING checkpoints are only ever created by
  // the app service accepting a generation request — the 'app' role, not 'worker' — in production.
  // apps/worker's test setup configures the *global* withTenantTransaction singleton to the 'worker'
  // role (matching what createContentAssetPersistence actually uses at runtime), so seeding a run has
  // to go through a dedicated 'app'-role connection instead, exactly like the app service would.
  let app: PrismaClient
  let dependenciesFactory: () => ContentAssetPipelineDependencies
  const store = new ContentAssetWorkflowStore(new OutboxStore(outboxConfig), new EventStore())

  beforeAll(() => {
    const postgres = getPostgres16Fixture()
    admin = createDatabaseClient(postgres.urls.admin)
    app = createDatabaseClient(postgres.urls.app)
    const config = loadNodeConfig({
      APP_ENV: 'test',
      NODE_ENV: 'test',
      DATABASE_URL: postgres.urls.worker,
      REDIS_URL: inject('aivoyaRedisUrl'),
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      BULLMQ_PREFIX: `aivoya:test:${randomUUID()}`,
    }, 'worker')
    const persistence = createContentAssetPersistence(config)
    dependenciesFactory = () => buildDependencies(persistence)
  })

  afterAll(async () => {
    await Promise.all([admin?.$disconnect(), app?.$disconnect()])
  })

  async function withAppTenantTransaction<T>(
    context: TenantTransactionContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }

  it('completes a second brochure generation for the same product by reusing the first run\'s verified REGIONAL_COPY instead of colliding on the unique key', async () => {
    const owner = await seedTenant('pipeline-reuse')
    const uploads = await seedUploads(owner, 3)
    const sourceUploadIds = uploads.map((upload) => upload.id)

    const runA = await createRunningJob(owner, sourceUploadIds)
    const runB = await createRunningJob(owner, sourceUploadIds)

    const dependencies = dependenciesFactory()
    const copyCalls: string[] = []
    const trackedDependencies: ContentAssetPipelineDependencies = {
      ...dependencies,
      regionalCopy: {
        ...dependencies.regionalCopy,
        submit: async (input) => {
          copyCalls.push((input.request as ContentAssetRegionalCopyInput).locale)
          return dependencies.regionalCopy.submit(input)
        },
      },
    }

    const inputA = await pipelineInput(owner, runA, uploads)
    const inputB = await pipelineInput(owner, runB, uploads)

    const pipeline = createContentAssetPipeline(trackedDependencies)
    const resultA = await pipeline.run(inputA)
    expect(resultA.status).toBe('SUCCEEDED')

    const resultB = await pipeline.run(inputB)
    expect(resultB.status).toBe('SUCCEEDED')

    // The whole point of the fix: the regional-copy provider is invoked exactly once per locale
    // (during run A) — run B's identical request must never be re-submitted (and, in live mode,
    // never re-billed).
    expect(copyCalls.sort()).toEqual(['en-US', 'zh-CN'])

    for (const step of ['REGIONAL_COPY_ZH_CN', 'REGIONAL_COPY_EN_US'] as const) {
      const checkpointA = await admin.contentAssetWorkflowCheckpoint.findUniqueOrThrow({
        where: { tenantId_workflowRunId_step: { tenantId: owner.tenantId, workflowRunId: runA.jobId, step } },
      })
      const checkpointB = await admin.contentAssetWorkflowCheckpoint.findUniqueOrThrow({
        where: { tenantId_workflowRunId_step: { tenantId: owner.tenantId, workflowRunId: runB.jobId, step } },
      })
      expect(checkpointA.status).toBe('SUCCEEDED')
      expect(checkpointB.status).toBe('SUCCEEDED')
      expect(checkpointA.providerRequestKeyHash).toMatch(/^[a-f0-9]{64}$/u)
      // Run B's row never holds run A's real request-key hash — it holds a derived, row-scoped
      // sentinel instead (see content-asset-workflow-store.ts#deriveReuseRequestKeyHash), which is
      // what let it start without violating cawc_provider_request_key.
      expect(checkpointB.providerRequestKeyHash).not.toBeNull()
      expect(checkpointB.providerRequestKeyHash).not.toBe(checkpointA.providerRequestKeyHash)
    }

    if (resultA.status !== 'SUCCEEDED' || resultB.status !== 'SUCCEEDED') throw new Error('expected success')
    // Both runs still produced their own independently verified, schema-valid manifest — the reused
    // copy went through the exact same persistOutput validation/fingerprinting as a fresh submission.
    expect(resultA.manifest.artifacts).toHaveLength(7)
    expect(resultB.manifest.artifacts).toHaveLength(7)
  }, 60_000)

  function buildDependencies(
    persistence: ContentAssetPipelineDependencies['persistence'],
  ): ContentAssetPipelineDependencies {
    const objects = new MemoryObjects()
    const vision = paidProvider<ContentAssetVisionRequest, ContentAssetStageOneReview>(
      identity('vision', 'vision-model', 'vision/1', 'b'),
      { submit: async ({ request }) => ({ status: 'SUCCEEDED', output: stageOneReviewFromRequest(request) }) },
    )
    const image = paidProvider<ContentAssetImageGenerationRequest, { bytes: Uint8Array, mimeType: 'image/png' }>(
      identity('aivo-internal', 'gpt-image-2', 'r11/1', 'c'),
      {
        // A real provider issues a fresh operation id per submission; this fake must too, or two
        // independent IMAGE_GENERATION submissions (one per run — this step is not reuse-eligible,
        // since its request key is scoped by artifact id) collide on the real DB's
        // (tenantId, providerId, providerOperationId) unique constraint, same as the defect this
        // suite exists to catch but for a different unique key.
        submit: async () => ({ status: 'ACCEPTED', operationId: `aivo-operation-${randomUUID()}` }),
        poll: async () => ({ status: 'SUCCEEDED', output: 'opaque-aivo-output' }),
        persist: async () => ({ bytes: Uint8Array.of(137, 80, 78, 71), mimeType: 'image/png' }),
      },
    )
    const copy = paidProvider<ContentAssetRegionalCopyInput, ContentAssetRegionalCopy>(
      identity('deepseek', 'deepseek-v4-flash', 'copy/1', 'd'),
      { submit: async ({ request }) => ({ status: 'SUCCEEDED', output: localizedCopy(request) }) },
    )
    return {
      admission: createExistingUploadAdmissionPort((candidateUploads) => ({
        accepted: candidateUploads.map((upload) => ({
          sourceId: upload.id,
          originalName: upload.originalName,
          mimeType: 'image/png',
          sha256: upload.sha256!,
          sizeBytes: Number(upload.verifiedSize),
        })),
        rejected: [],
      })),
      vision,
      imageGeneration: image,
      regionalCopy: copy,
      persistence,
      objects,
      pdfRenderer: {
        async render() {
          return Uint8Array.from(Buffer.from('%PDF-1.7\nfixture'))
        },
      },
      posterComposer: {
        // Fake, deterministic per locale — this suite exercises real Postgres, not the real
        // Python/Pillow poster compositor (see runtime/poster-compositor.ts), same as pdfRenderer
        // above fakes real Chromium.
        async compose({ locale }) {
          return Uint8Array.from(Buffer.from(`FAKE-POSTER-PNG:${locale}`))
        },
      },
    }
  }

  async function pipelineInput(
    context: TenantTransactionContext,
    run: Readonly<{ jobId: string, inputFingerprint: string }>,
    fileUploads: readonly Awaited<ReturnType<typeof seedUploads>>,
  ): Promise<ContentAssetPipelineInput> {
    const view = await withTenantTransaction(context, (tx) => store.getView(tx, run.jobId))
    const artifactsByUploadId = new Map(
      view.artifacts.filter((artifact) => artifact.kind === 'INPUT_IMAGE')
        .map((artifact) => [artifact.uploadId!, artifact]),
    )
    // The pipeline reads raw bytes back for every referenced INPUT_IMAGE artifact via
    // dependencies.objects.get; MemoryObjects.get returns deterministic fixture bytes for any
    // INPUT_IMAGE artifact it wasn't explicitly seeded with, so nothing needs pre-populating here.
    const ordered = fileUploads.map((upload) => {
      const artifact = artifactsByUploadId.get(upload.id)
      if (!artifact) throw new Error(`missing INPUT_IMAGE artifact for upload ${upload.id}`)
      return {
        upload: toUploadView(upload),
        width: 1200,
        height: 1200,
        privacyFlags: [],
        inputArtifact: artifact,
      }
    })
    return {
      schemaVersion: 'content-asset-workflow-runtime-input/2',
      inputMode: 'VISUAL_REFERENCE',
      tenantId: context.tenantId,
      jobId: run.jobId,
      workflowRunId: run.jobId,
      jobGeneration: 0,
      attemptNumber: 1,
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      inputFingerprint: run.inputFingerprint,
      uploads: ordered,
      imageGeneration: {
        prompt: 'reuse-fixture prompt', promptProfileVersion: 'visual-reference-image/2', providerProfileVersion: 'r11/1',
      },
      regionalCopy: {
        promptProfileVersion: 'copy-prompt/1', modelProfileVersion: 'copy/1',
        regionProfileVersions: { 'zh-CN': 'zh/1', 'en-US': 'en/1' },
      },
    }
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

  async function seedUploads(context: TenantTransactionContext, count: number) {
    return Promise.all(Array.from({ length: count }, (_, index) => admin.fileUpload.create({ data: {
      tenantId: context.tenantId,
      purpose: 'CONTENT_ASSET_WORKFLOW',
      providerKey: 's3',
      providerUploadId: `content-asset-${randomUUID()}`,
      objectKey: `content-asset-input/${randomUUID()}.png`,
      originalName: `input-${index}.png`,
      declaredMimeType: 'image/png',
      declaredSize: 128n,
      declaredSha256: sha((index + 1).toString()),
      detectedMimeType: 'image/png',
      verifiedSize: 128n,
      sha256: sha((index + 1).toString()),
      status: 'COMPLETED',
      partSize: 128n,
      partCount: 1,
      expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      completedAt: new Date(),
      createdById: context.actorId,
    } })))
  }

  async function createRunningJob(
    context: TenantTransactionContext,
    sourceUploadIds: string[],
  ): Promise<Readonly<{ jobId: string, inputFingerprint: string }>> {
    const jobId = randomUUID()
    const { inputFingerprint } = await withAppTenantTransaction(context, (tx) => store.createOrReplay(tx, {
      ...context,
      jobId,
      correlationId: randomUUID(),
      idempotencyKey: `pipeline-reuse-${randomUUID()}`,
      sourceUploadIds,
      workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
      maxAttempts: 3,
    }))
    await admin.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', attemptCount: 1, startedAt: new Date(), heartbeatAt: new Date() },
    })
    return { jobId, inputFingerprint }
  }
})

class MemoryObjects implements ContentAssetPipelineDependencies['objects'] {
  private readonly values = new Map<string, Uint8Array>()

  async put(input: Readonly<{
    execution: ContentAssetWorkflowExecution
    artifactKey: string
    content: Uint8Array
    mimeType: string
  }>) {
    const objectKey = `workflow/${input.execution.jobId}/${input.artifactKey}`
    this.values.set(objectKey, Uint8Array.from(input.content))
    return {
      storageProvider: 'memory',
      objectKey,
      sha256: sha('0'),
      byteSize: BigInt(input.content.byteLength),
    }
  }

  async get(input: Readonly<{ artifact: ContentAssetWorkflowArtifact, signal: AbortSignal }>) {
    const existing = this.values.get(input.artifact.objectKey)
    if (existing) return existing
    // INPUT_IMAGE artifacts were persisted directly by store.createOrReplay (not through this fake's
    // put), so their bytes were never recorded here — any deterministic content is fine, the pipeline
    // only needs *some* readable bytes for each referenced source image.
    if (input.artifact.kind === 'INPUT_IMAGE') return Uint8Array.of(1, 2, 3)
    throw new Error(`OBJECT_MISSING:${input.artifact.objectKey}`)
  }
}

function paidProvider<Request, Persisted>(
  providerIdentity: ContentAssetProviderIdentity,
  overrides: Partial<ContentAssetPaidProviderPort<Request, Persisted>>,
): ContentAssetPaidProviderPort<Request, Persisted> & { identity: ContentAssetProviderIdentity } {
  return {
    identity: providerIdentity,
    submit: async () => ({ status: 'SUCCEEDED' as const, output: undefined }),
    recover: async () => ({ status: 'UNKNOWN' as const }),
    poll: async () => ({ status: 'FAILED' as const, errorCode: 'POLL_UNSUPPORTED' }),
    persist: async ({ output }) => output as Persisted,
    ...overrides,
  }
}

function identity(
  providerId: string, modelId: string, profileVersion: string, letter: string,
): ContentAssetProviderIdentity {
  return {
    providerId, modelId, modelVersion: '2026-08-24', profileVersion,
    templateVersion: null, promptFingerprint: sha(letter),
  }
}

function toUploadView(upload: Readonly<{
  id: string
  originalName: string
  declaredMimeType: string
  detectedMimeType: string | null
  declaredSize: bigint
  verifiedSize: bigint | null
  sha256: string | null
  status: string
  partSize: bigint
  partCount: number
  expiresAt: Date
  completedAt: Date | null
  createdAt: Date
}>): UploadView {
  return {
    id: upload.id,
    originalName: upload.originalName,
    declaredMimeType: upload.declaredMimeType,
    detectedMimeType: upload.detectedMimeType,
    declaredSize: upload.declaredSize.toString(),
    verifiedSize: upload.verifiedSize?.toString() ?? null,
    sha256: upload.sha256,
    status: upload.status as UploadView['status'],
    partSize: upload.partSize.toString(),
    partCount: upload.partCount,
    expiresAt: upload.expiresAt.toISOString(),
    completedAt: upload.completedAt?.toISOString() ?? null,
    createdAt: upload.createdAt.toISOString(),
  }
}

function stageOneReviewFromRequest(request: unknown) {
  const { sources } = request as { sources: readonly { sourceId: string, mimeType: string, sha256: string }[] }
  return stageOneReview(sources.map((source) => source.sourceId).slice().sort())
}

function stageOneReview(sourceIds: readonly string[]) {
  const source = sourceIds.slice().sort()[0]!
  const observed = {
    state: 'OBSERVED' as const, value: 'Fixture Product', evidenceBlockIds: [evidenceId], confidence: 0.99,
  }
  return {
    schemaVersion: 'content-asset-stage-one/1' as const,
    // Deliberately constant across both runs: a real vision model would produce the same semantic
    // review for the same product photos regardless of which artifact IDs happen to wrap them in
    // each run, which is exactly the condition that makes REGIONAL_COPY's request-key hash collide
    // cross-run and is what this suite exists to exercise.
    inputFingerprint: sha('7'),
    semanticOutputFingerprint: sha('8'),
    evidenceBundle: {
      schemaVersion: 'content-asset-evidence/1' as const,
      sources: sourceIds.map((sourceId) => ({
        sourceId, mimeType: 'image/png' as const, sha256: sourceSha(sourceId), sizeBytes: 128,
        width: 1200, height: 1200, privacyFlags: [],
      })),
      evidenceBlocks: [{
        evidenceBlockId: evidenceId, sourceId: source, modality: 'VISUAL' as const,
        category: 'PRODUCT_IDENTITY' as const, region: { x: 0, y: 0, width: 1, height: 1 },
        rawContent: 'Fixture Product', normalizedContent: 'Fixture Product', confidence: 0.99,
        publicUse: 'ALLOW' as const,
      }],
      productGroup: {
        groupId: 'group-primary', sourceIds: sourceIds.slice().sort(),
        evidenceBlockIds: [evidenceId], confidence: 0.99,
      },
      warnings: [],
    },
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1' as const,
      productName: observed, category: observed, visibleFeatures: [observed], sensitiveFindings: [],
    },
    readiness: {
      schemaVersion: 'content-asset-readiness/1' as const, level: 'LIGHT' as const,
      status: 'REVIEW_REQUIRED' as const, missingEvidence: ['SPECIFICATION_SHEET' as const],
      supplementSuggestions: ['SPECIFICATION_SHEET' as const],
    },
  }
}

function localizedCopy(input: ContentAssetRegionalCopyInput): ContentAssetRegionalCopy {
  return {
    schemaVersion: 'content-asset-regional-copy/1', locale: input.locale,
    profileReviewStatus: input.profileReviewStatus, inputFingerprint: sha(input.locale === 'zh-CN' ? '3' : '4'),
    semanticOutputFingerprint: sha(input.locale === 'zh-CN' ? '5' : '6'),
    sourceProfileFingerprint: input.sourceProfileFingerprint, regionProfileVersion: input.regionProfileVersion,
    promptProfileVersion: input.promptProfileVersion, modelProfileVersion: input.modelProfileVersion,
    immutableFacts: input.immutableFacts,
    title: { claimStrength: 'HARD', text: 'Fixture Product', evidenceBlockIds: [evidenceId] },
    summary: { claimStrength: 'SOFT', text: 'Visible facts.', evidenceBlockIds: [] },
    visibleFeatures: [{ claimStrength: 'HARD', text: 'Visible feature.', evidenceBlockIds: [evidenceId] }],
    disclaimer: { claimStrength: 'SOFT', text: 'Image evidence only.', evidenceBlockIds: [] },
    cta: { claimStrength: 'SOFT', text: 'Contact us.', evidenceBlockIds: [] },
  }
}
