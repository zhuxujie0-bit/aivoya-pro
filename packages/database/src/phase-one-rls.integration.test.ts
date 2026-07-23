import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient, type DatabaseClient } from './client.js'
import type { Prisma, PrismaClient } from './generated/prisma/client.js'
import { getPostgres16Fixture } from './testing/index.js'

type PhaseOneGraph = Awaited<ReturnType<typeof seedGraph>>

describe('phase one runtime-role RLS matrix', () => {
  const fixture = getPostgres16Fixture()
  const admin = fixture.createAdminClient()
  const app = createDatabaseClient(fixture.urls.app)
  const worker = createDatabaseClient(fixture.urls.worker)
  let tenantA: PhaseOneGraph
  let tenantB: PhaseOneGraph

  beforeAll(async () => {
    tenantA = await seedGraph(admin, 'a')
    tenantB = await seedGraph(admin, 'b')
  })

  afterAll(async () => {
    await admin.$disconnect()
    await app.$disconnect()
    await worker.$disconnect()
  })

  for (const [role, client] of [['app', app], ['worker', worker]] as const) {
    it(`${role} isolates every phase-one row, relation, count, aggregate, and raw query`, async () => {
      const visible = await runtimeTransaction(client, tenantA, async (tx) => {
        const product = await tx.product.findUnique({
          where: { id: tenantA.productId },
        })
        const files = await tx.product.findUnique({
          where: { id: tenantA.productId },
          select: { files: { include: { evidence: true, parseJobs: true } } },
        })
        const parseJobs = await tx.product.findUnique({
          where: { id: tenantA.productId },
          select: { parseJobs: true },
        })
        const knowledgeEntries = await tx.product.findUnique({
          where: { id: tenantA.productId },
          select: { knowledgeEntries: { include: { versions: { include: { evidence: true } } } } },
        })
        const contentAssets = await tx.product.findUnique({
          where: { id: tenantA.productId },
          select: { contentAssets: { include: { versions: true } } },
        })
        const foreignProduct = await tx.product.findUnique({ where: { id: tenantB.productId } })
        const counts = [
          await tx.product.count(),
          await tx.fileUpload.count(),
          await tx.productFile.count(),
          await tx.parseJob.count(),
          await tx.knowledgeEntry.count(),
          await tx.knowledgeVersion.count(),
          await tx.knowledgeEvidence.count(),
          await tx.brandProfile.count(),
          await tx.brandProfileVersion.count(),
          await tx.assetFolder.count(),
          await tx.contentAsset.count(),
          await tx.contentAssetVersion.count(),
          await tx.generationRecord.count(),
          await tx.generationInput.count(),
        ]
        const aggregate = await tx.product.aggregate({
          _count: { _all: true },
          _min: { createdAt: true },
          _max: { createdAt: true },
        })
        const raw = await tx.$queryRaw<Array<{ tableName: string; tenantId: string; rows: bigint }>>`
          SELECT 'products' AS "tableName", min(tenant_id::text) AS "tenantId", count(*) AS rows FROM products
          UNION ALL
          SELECT 'knowledge_versions', min(tenant_id::text), count(*) FROM knowledge_versions
          UNION ALL
          SELECT 'content_asset_versions', min(tenant_id::text), count(*) FROM content_asset_versions
          UNION ALL
          SELECT 'generation_inputs', min(tenant_id::text), count(*) FROM generation_inputs
          ORDER BY "tableName"
        `
        return {
          product: {
            ...product,
            files: files?.files,
            parseJobs: parseJobs?.parseJobs,
            knowledgeEntries: knowledgeEntries?.knowledgeEntries,
            contentAssets: contentAssets?.contentAssets,
          },
          foreignProduct,
          counts,
          aggregate,
          raw,
        }
      })

      expect(visible.foreignProduct).toBeNull()
      expect(visible.counts).toEqual(Array.from({ length: 14 }, () => 1))
      expect(visible.aggregate._count._all).toBe(1)
      expect(visible.aggregate._min.createdAt).toBeInstanceOf(Date)
      expect(visible.aggregate._max.createdAt).toBeInstanceOf(Date)
      expect(visible.raw).toEqual([
        { tableName: 'content_asset_versions', tenantId: tenantA.tenantId, rows: 1n },
        { tableName: 'generation_inputs', tenantId: tenantA.tenantId, rows: 1n },
        { tableName: 'knowledge_versions', tenantId: tenantA.tenantId, rows: 1n },
        { tableName: 'products', tenantId: tenantA.tenantId, rows: 1n },
      ])
      expect(visible.product).toMatchObject({
        id: tenantA.productId,
        tenantId: tenantA.tenantId,
        files: [{
          id: tenantA.productFileId,
          evidence: [{ tenantId: tenantA.tenantId }],
          parseJobs: [{ tenantId: tenantA.tenantId }],
        }],
        parseJobs: [{ tenantId: tenantA.tenantId }],
        knowledgeEntries: [{
          tenantId: tenantA.tenantId,
          versions: [{ tenantId: tenantA.tenantId, evidence: [{ tenantId: tenantA.tenantId }] }],
        }],
        contentAssets: [{
          tenantId: tenantA.tenantId,
          versions: [{ tenantId: tenantA.tenantId, generationRecordId: tenantA.generationRecordId }],
        }],
      })
      expect(JSON.stringify(visible.product, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value)).not.toContain(tenantB.tenantId)
    })
  }

  it('returns no phase-one rows when app has no transaction-local tenant context', async () => {
    expect([
      await app.product.count(),
      await app.knowledgeVersion.count(),
      await app.contentAsset.count(),
      await app.generationRecord.count(),
    ]).toEqual([0, 0, 0, 0])
  })

  it('rejects cross-tenant composite links through both runtime roles', async () => {
    const suffix = randomUUID()
    const freshUpload = await admin.fileUpload.create({
      data: {
        tenantId: tenantA.tenantId,
        providerKey: 'test',
        providerUploadId: `provider-composite-${suffix}`,
        objectKey: `tenants/${tenantA.tenantId}/uploads/${suffix}/fresh.pdf`,
        originalName: 'fresh.pdf',
        declaredMimeType: 'application/pdf',
        declaredSize: 1n,
        detectedMimeType: 'application/pdf',
        verifiedSize: 1n,
        sha256: 'f'.repeat(64),
        status: 'COMPLETED',
        partSize: 5_242_880n,
        partCount: 1,
        expiresAt: new Date(Date.now() + 60_000),
        completedAt: new Date(),
        createdById: tenantA.actorId,
      },
    })
    const freshBackgroundJob = await admin.backgroundJob.create({
      data: {
        tenantId: tenantA.tenantId,
        type: 'content.generate-text.v1',
        businessKey: `phase-one-rls-composite:${suffix}`,
        requestedById: tenantA.actorId,
        requestId: randomUUID(),
        input: { purpose: 'composite-isolation' },
        maxAttempts: 5,
      },
    })
    const freshGenerationRecord = await admin.generationRecord.create({
      data: {
        tenantId: tenantA.tenantId,
        backgroundJobId: freshBackgroundJob.id,
        purpose: 'EMAIL',
        promptTemplateKey: 'evidence_bound_text_generation',
        promptTemplateVersion: '1.0.0',
        requestHash: 'e'.repeat(64),
        requestSnapshot: { purpose: 'composite-isolation' },
        reservedUnits: 1n,
        createdById: tenantA.actorId,
      },
    })

    expect(freshUpload.consumedAt).toBeNull()
    await expect(admin.productFile.count({
      where: { tenantId: tenantA.tenantId, uploadId: freshUpload.id },
    })).resolves.toBe(0)
    await expect(admin.generationInput.count({
      where: { generationRecordId: freshGenerationRecord.id },
    })).resolves.toBe(0)

    const appError = await captureRejection(runtimeTransaction(app, tenantA, (tx) => tx.productFile.create({
      data: {
        tenantId: tenantA.tenantId,
        productId: tenantB.productId,
        uploadId: freshUpload.id,
        objectKey: freshUpload.objectKey,
        originalName: 'forbidden.pdf',
        mimeType: 'application/pdf',
        size: 1n,
        sha256: 'e'.repeat(64),
        kind: 'DOCUMENT',
        createdById: tenantA.actorId,
      },
    })))
    expect(appError).toMatchObject({
      code: 'P2003',
      meta: {
        driverAdapterError: {
          cause: {
            constraint: { index: 'product_files_tenant_id_product_id_fkey' },
            kind: 'ForeignKeyConstraintViolation',
            originalCode: '23503',
          },
        },
        modelName: 'ProductFile',
      },
    })

    const workerError = await captureRejection(runtimeTransaction(worker, tenantA, (tx) => tx.generationInput.create({
      data: {
        tenantId: tenantA.tenantId,
        generationRecordId: freshGenerationRecord.id,
        knowledgeVersionId: tenantB.knowledgeVersionId,
        ordinal: 0,
      },
    })))
    expect(workerError).toMatchObject({
      code: 'P2003',
      meta: {
        driverAdapterError: {
          cause: {
            constraint: { index: 'generation_inputs_tenant_id_knowledge_version_id_fkey' },
            kind: 'ForeignKeyConstraintViolation',
            originalCode: '23503',
          },
        },
        modelName: 'GenerationInput',
      },
    })

    await expect(admin.productFile.count({
      where: { tenantId: tenantA.tenantId, uploadId: freshUpload.id },
    })).resolves.toBe(0)
    await expect(admin.generationInput.count({
      where: { generationRecordId: freshGenerationRecord.id },
    })).resolves.toBe(0)
  })
})

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected operation to reject')
}

async function runtimeTransaction<T>(
  client: DatabaseClient,
  graph: Pick<PhaseOneGraph, 'tenantId' | 'actorId'>,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${graph.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${graph.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`
    return callback(tx)
  })
}

async function seedGraph(admin: PrismaClient, label: string) {
  const suffix = randomUUID()
  const actor = await admin.user.create({
    data: {
      emailNormalized: `phase-one-rls-${label}-${suffix}@aivoya.local`,
      displayName: `Phase One RLS ${label}`,
    },
  })
  const tenant = await admin.tenant.create({
    data: {
      slug: `phase-one-rls-${label}-${suffix}`,
      name: `Phase One RLS ${label}`,
      createdById: actor.id,
    },
  })
  const product = await admin.product.create({
    data: {
      tenantId: tenant.id,
      name: `Product ${label}`,
      createdById: actor.id,
      updatedById: actor.id,
    },
  })
  const upload = await admin.fileUpload.create({
    data: {
      tenantId: tenant.id,
      providerKey: 'test',
      providerUploadId: `provider-${suffix}`,
      objectKey: `tenants/${tenant.id}/uploads/${suffix}/source.pdf`,
      originalName: 'source.pdf',
      declaredMimeType: 'application/pdf',
      declaredSize: 10n,
      detectedMimeType: 'application/pdf',
      verifiedSize: 10n,
      sha256: 'a'.repeat(64),
      status: 'COMPLETED',
      partSize: 5_242_880n,
      partCount: 1,
      expiresAt: new Date(Date.now() + 60_000),
      completedAt: new Date(),
      createdById: actor.id,
    },
  })
  const productFile = await admin.productFile.create({
    data: {
      tenantId: tenant.id,
      productId: product.id,
      uploadId: upload.id,
      objectKey: upload.objectKey,
      originalName: upload.originalName,
      mimeType: upload.detectedMimeType!,
      size: upload.verifiedSize!,
      sha256: upload.sha256!,
      kind: 'DOCUMENT',
      createdById: actor.id,
    },
  })
  const parseBackgroundJob = await admin.backgroundJob.create({
    data: {
      tenantId: tenant.id,
      type: 'product.parse.v1',
      businessKey: `phase-one-rls-parse:${suffix}`,
      requestedById: actor.id,
      requestId: randomUUID(),
      input: { parseJobId: randomUUID() },
      maxAttempts: 5,
    },
  })
  const parseJob = await admin.parseJob.create({
    data: {
      tenantId: tenant.id,
      productId: product.id,
      productFileId: productFile.id,
      backgroundJobId: parseBackgroundJob.id,
      pipelineVersion: '1.0.0',
      requestedById: actor.id,
    },
  })
  const knowledgeEntry = await admin.knowledgeEntry.create({
    data: {
      tenantId: tenant.id,
      productId: product.id,
      dimension: 'FACTS',
      currentVersionNumber: 1,
      createdById: actor.id,
      updatedById: actor.id,
    },
  })
  const knowledgeVersion = await admin.knowledgeVersion.create({
    data: {
      tenantId: tenant.id,
      entryId: knowledgeEntry.id,
      versionNumber: 1,
      title: `Fact ${label}`,
      body: `Evidence-backed fact ${label}`,
      confidence: 90,
      origin: 'HUMAN_REVISED',
      sourceParseJobId: parseJob.id,
      createdById: actor.id,
    },
  })
  await admin.knowledgeEvidence.create({
    data: {
      tenantId: tenant.id,
      knowledgeVersionId: knowledgeVersion.id,
      productFileId: productFile.id,
      locatorType: 'PAGE',
      pageNumber: 1,
      excerpt: `Source ${label}`,
      excerptSha256: 'b'.repeat(64),
      confidence: 90,
    },
  })
  const brandProfile = await admin.brandProfile.create({
    data: {
      tenantId: tenant.id,
      name: 'Default',
      currentVersionNumber: 1,
      createdById: actor.id,
      updatedById: actor.id,
      versions: {
        create: {
          versionNumber: 1,
          voice: 'Precise',
          forbiddenClaims: [],
          requiredDisclaimers: [],
          companyFacts: {},
          createdById: actor.id,
        },
      },
    },
  })
  const folder = await admin.assetFolder.create({
    data: {
      tenantId: tenant.id,
      name: `Folder ${label}`,
      normalizedName: `folder ${label}`,
      createdById: actor.id,
      updatedById: actor.id,
    },
  })
  const generationBackgroundJob = await admin.backgroundJob.create({
    data: {
      tenantId: tenant.id,
      type: 'content.generate-text.v1',
      businessKey: `phase-one-rls-generation:${suffix}`,
      requestedById: actor.id,
      requestId: randomUUID(),
      input: { generationRecordId: randomUUID() },
      maxAttempts: 5,
    },
  })
  const generationRecord = await admin.generationRecord.create({
    data: {
      tenantId: tenant.id,
      backgroundJobId: generationBackgroundJob.id,
      purpose: 'EMAIL',
      promptTemplateKey: 'evidence_bound_text_generation',
      promptTemplateVersion: '1.0.0',
      requestHash: 'c'.repeat(64),
      requestSnapshot: { productId: product.id, channel: 'EMAIL' },
      reservedUnits: 1n,
      createdById: actor.id,
    },
  })
  await admin.generationInput.create({
    data: {
      tenantId: tenant.id,
      generationRecordId: generationRecord.id,
      knowledgeVersionId: knowledgeVersion.id,
      ordinal: 0,
    },
  })
  const asset = await admin.contentAsset.create({
    data: {
      tenantId: tenant.id,
      folderId: folder.id,
      productId: product.id,
      kind: 'COPY',
      currentVersionNumber: 1,
      createdById: actor.id,
      updatedById: actor.id,
    },
  })
  await admin.contentAssetVersion.create({
    data: {
      tenantId: tenant.id,
      assetId: asset.id,
      versionNumber: 1,
      title: `Generated ${label}`,
      body: `Generated body ${label}`,
      language: 'en',
      channel: 'EMAIL',
      market: 'US',
      targetRole: 'Buyer',
      generationRecordId: generationRecord.id,
      createdById: actor.id,
    },
  })
  return {
    tenantId: tenant.id,
    actorId: actor.id,
    productId: product.id,
    uploadId: upload.id,
    productFileId: productFile.id,
    parseJobId: parseJob.id,
    knowledgeEntryId: knowledgeEntry.id,
    knowledgeVersionId: knowledgeVersion.id,
    brandProfileId: brandProfile.id,
    folderId: folder.id,
    assetId: asset.id,
    generationRecordId: generationRecord.id,
    generationJobId: generationBackgroundJob.id,
  }
}
