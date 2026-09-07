import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabaseClient, type PrismaClient } from './index.js';
import { getPostgres16Fixture, type Postgres16Fixture } from './testing/index.js';
import { withTenantTransaction } from './tenant-transaction.js';

describe('phase one PostgreSQL schema', () => {
  let fixture: Postgres16Fixture;
  let admin: PrismaClient;
  let migrator: PrismaClient;
  let actorId: string;
  let tenantAId: string;
  let tenantBId: string;

  beforeAll(async () => {
    fixture = getPostgres16Fixture();
    admin = createDatabaseClient(fixture.urls.admin);
    migrator = createDatabaseClient(fixture.urls.migrator);

    const suffix = randomUUID();
    const actor = await admin.user.create({
      data: {
        emailNormalized: `phase-one-schema-${suffix}@aivoya.local`,
        displayName: 'Phase One Schema Actor',
      },
    });
    actorId = actor.id;

    const [tenantA, tenantB] = await Promise.all([
      admin.tenant.create({
        data: { slug: `phase-one-a-${suffix}`, name: 'Phase One A', createdById: actorId },
      }),
      admin.tenant.create({
        data: { slug: `phase-one-b-${suffix}`, name: 'Phase One B', createdById: actorId },
      }),
    ]);
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;
  });

  afterAll(async () => {
    await admin?.$disconnect();
    await migrator?.$disconnect();
  });

  it('forces RLS and blocks cross-tenant relations and aggregates', async () => {
    const productA = await createProduct(tenantAId, 'Tenant A Product');
    await createProduct(tenantBId, 'Tenant B Product');

    await expect(
      withTenantTransaction(
        { tenantId: tenantAId, actorId, requestId: randomUUID() },
        async (tx) => ({
          rows: await tx.product.findMany(),
          count: await tx.product.count(),
        }),
      ),
    ).resolves.toMatchObject({
      rows: [{ id: productA.id, tenantId: tenantAId }],
      count: 1,
    });

    const uploadB = await createCompletedUpload(tenantBId);
    await expect(
      admin.productFile.create({
        data: {
          tenantId: tenantAId,
          productId: productA.id,
          uploadId: uploadB.id,
          objectKey: uploadB.objectKey,
          originalName: uploadB.originalName,
          mimeType: uploadB.detectedMimeType!,
          size: uploadB.verifiedSize!,
          sha256: uploadB.sha256!,
          kind: 'DOCUMENT',
          createdById: actorId,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects mutation of immutable knowledge and asset history', async () => {
    const product = await createProduct(tenantAId, `Immutable ${randomUUID()}`);
    const entry = await admin.knowledgeEntry.create({
      data: {
        tenantId: tenantAId,
        productId: product.id,
        dimension: 'FACTS',
        currentVersionNumber: 1,
        createdById: actorId,
        updatedById: actorId,
      },
    });
    const version = await admin.knowledgeVersion.create({
      data: {
        tenantId: tenantAId,
        entryId: entry.id,
        versionNumber: 1,
        title: 'Immutable fact',
        body: 'A source-backed product fact.',
        confidence: 90,
        origin: 'HUMAN_REVISED',
        createdById: actorId,
      },
    });

    await expect(
      admin.$executeRawUnsafe(
        'UPDATE knowledge_versions SET body = $1 WHERE id = $2::uuid',
        'tampered',
        version.id,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      admin.$executeRawUnsafe(
        'DELETE FROM knowledge_versions WHERE id = $1::uuid',
        version.id,
      ),
    ).rejects.toThrow(/append-only/);
  });

  it('enforces evidence locator and asset payload checks', async () => {
    const product = await createProduct(tenantAId, `Checks ${randomUUID()}`);
    const upload = await createCompletedUpload(tenantAId);
    const file = await admin.productFile.create({
      data: {
        tenantId: tenantAId,
        productId: product.id,
        uploadId: upload.id,
        objectKey: upload.objectKey,
        originalName: upload.originalName,
        mimeType: upload.detectedMimeType!,
        size: upload.verifiedSize!,
        sha256: upload.sha256!,
        kind: 'DOCUMENT',
        createdById: actorId,
      },
    });
    const entry = await admin.knowledgeEntry.create({
      data: {
        tenantId: tenantAId,
        productId: product.id,
        dimension: 'BENEFITS',
        currentVersionNumber: 1,
        createdById: actorId,
        updatedById: actorId,
      },
    });
    const version = await admin.knowledgeVersion.create({
      data: {
        tenantId: tenantAId,
        entryId: entry.id,
        versionNumber: 1,
        title: 'Checked benefit',
        body: 'Evidence is required.',
        confidence: 80,
        origin: 'HUMAN_REVISED',
        createdById: actorId,
      },
    });

    await expect(
      admin.knowledgeEvidence.create({
        data: {
          tenantId: tenantAId,
          knowledgeVersionId: version.id,
          productFileId: file.id,
          locatorType: 'PAGE',
          excerpt: 'Missing its required page number.',
          excerptSha256: 'a'.repeat(64),
          confidence: 80,
        },
      }),
    ).rejects.toThrow();

    await expect(admin.knowledgeEvidence.create({
      data: {
        tenantId: tenantAId,
        knowledgeVersionId: version.id,
        productFileId: file.id,
        locatorType: 'PAGE',
        archiveEntryPath: 'technical/specs.pdf',
        pageNumber: 7,
        excerpt: 'Archive member page evidence.',
        excerptSha256: 'b'.repeat(64),
        confidence: 85,
      },
    })).resolves.toMatchObject({
      locatorType: 'PAGE',
      archiveEntryPath: 'technical/specs.pdf',
      pageNumber: 7,
    });

    for (const archiveEntryPath of [
      '../escape.pdf', '/absolute.pdf', 'C:/windows.pdf', 'nested\\windows.pdf',
      'nested//file.pdf', 'nested/\u0000file.pdf', 'x'.repeat(513),
    ]) {
      await expect(admin.knowledgeEvidence.create({
        data: {
          tenantId: tenantAId,
          knowledgeVersionId: version.id,
          productFileId: file.id,
          locatorType: 'PAGE',
          archiveEntryPath,
          pageNumber: 8,
          excerpt: 'Unsafe archive path.',
          excerptSha256: 'c'.repeat(64),
          confidence: 80,
        },
      })).rejects.toThrow();
    }

    const asset = await admin.contentAsset.create({
      data: {
        tenantId: tenantAId,
        productId: product.id,
        kind: 'COPY',
        currentVersionNumber: 1,
        createdById: actorId,
        updatedById: actorId,
      },
    });
    await expect(
      admin.contentAssetVersion.create({
        data: {
          tenantId: tenantAId,
          assetId: asset.id,
          versionNumber: 1,
          title: 'Missing payload',
          createdById: actorId,
        },
      }),
    ).rejects.toThrow();
  });

  it('keeps every phase-one table owned by aivoya_owner', async () => {
    const names = [
      'products',
      'file_uploads',
      'product_files',
      'parse_jobs',
      'knowledge_entries',
      'knowledge_versions',
      'knowledge_evidence',
      'brand_profiles',
      'brand_profile_versions',
      'asset_folders',
      'content_assets',
      'content_asset_versions',
      'generation_records',
      'generation_inputs',
    ];
    const tables = await migrator.$queryRawUnsafe<Array<{ tablename: string; tableowner: string }>>(
      `SELECT tablename, tableowner
       FROM pg_tables
       WHERE schemaname = 'public' AND tablename = ANY($1::text[])
       ORDER BY tablename`,
      names,
    );

    expect(tables).toHaveLength(names.length);
    expect(tables.every(({ tableowner }) => tableowner === 'aivoya_owner')).toBe(true);
  });

  function createProduct(tenantId: string, name: string) {
    return admin.product.create({
      data: { tenantId, name, createdById: actorId, updatedById: actorId },
    });
  }

  function createCompletedUpload(tenantId: string) {
    const id = randomUUID();
    return admin.fileUpload.create({
      data: {
        tenantId,
        providerKey: 'test',
        providerUploadId: `provider-${id}`,
        objectKey: `tenants/${tenantId}/uploads/${id}`,
        originalName: 'source.pdf',
        declaredMimeType: 'application/pdf',
        declaredSize: 1024n,
        detectedMimeType: 'application/pdf',
        verifiedSize: 1024n,
        sha256: 'f'.repeat(64),
        status: 'COMPLETED',
        partSize: 5_242_880n,
        partCount: 1,
        expiresAt: new Date(Date.now() + 60_000),
        completedAt: new Date(),
        createdById: actorId,
      },
    });
  }
});
