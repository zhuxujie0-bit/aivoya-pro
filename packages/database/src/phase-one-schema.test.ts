import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const prismaSchema = readFileSync(
  new URL('../prisma/schema.prisma', import.meta.url),
  'utf8',
);
const phaseOneDomainMigration = readFileSync(
  new URL('../prisma/migrations/20260722110000_phase_one_domain/migration.sql', import.meta.url),
  'utf8',
);
const generationLifecycleMigration = readFileSync(
  new URL(
    '../prisma/migrations/20260723090000_generation_record_lifecycle/migration.sql',
    import.meta.url,
  ),
  'utf8',
);
const productEvidenceV2Migration = readFileSync(
  new URL('../prisma/migrations/20260902100000_product_evidence_v2/migration.sql', import.meta.url),
  'utf8',
);

const phaseOneModels = [
  'Product',
  'FileUpload',
  'ProductFile',
  'ParseJob',
  'KnowledgeEntry',
  'KnowledgeVersion',
  'KnowledgeEvidence',
  'BrandProfile',
  'BrandProfileVersion',
  'AssetFolder',
  'ContentAsset',
  'ContentAssetVersion',
  'GenerationRecord',
  'GenerationInput',
] as const;

const immutableVersionModels = [
  'KnowledgeVersion',
  'KnowledgeEvidence',
  'BrandProfileVersion',
  'ContentAssetVersion',
  'GenerationRecord',
  'GenerationInput',
] as const;

function modelBlock(modelName: string): string {
  const match = prismaSchema.match(
    new RegExp(`model ${modelName} \\{([\\s\\S]*?)\\n\\}`),
  );

  return match?.[1] ?? '';
}

describe('phase one Prisma schema', () => {
  it.each(phaseOneModels)('defines tenant-scoped model %s', (modelName) => {
    const block = modelBlock(modelName);

    expect(block).not.toBe('');
    expect(block).toMatch(/tenantId\s+String/);
    expect(block).toMatch(/@@(?:id|unique)\(\[tenantId,/);
  });

  it.each(immutableVersionModels)(
    'keeps immutable evidence and provenance model %s append-only by shape',
    (modelName) => {
      const block = modelBlock(modelName);

      expect(block).not.toMatch(/updatedAt/);
      expect(block).not.toMatch(/deletedAt/);
    },
  );

  it('runs generation lifecycle object DDL as aivoya_owner', () => {
    expect(generationLifecycleMigration.trimStart()).toMatch(
      /^SET ROLE aivoya_owner;\s/,
    );
    expect(generationLifecycleMigration).toMatch(
      /CREATE OR REPLACE FUNCTION app_private\.enforce_generation_record_lifecycle\(\)/,
    );
    expect(generationLifecycleMigration).toMatch(
      /CREATE TRIGGER generation_records_lifecycle/,
    );
    expect(generationLifecycleMigration).toMatch(
      /CREATE TRIGGER generation_records_delete_rejected/,
    );
    expect(generationLifecycleMigration.trimEnd()).toMatch(/RESET ROLE;$/);
  });

  it('preserves the generation-record upgrade contract from the phase-one snapshot', () => {
    expect(phaseOneDomainMigration).toMatch(
      /table_name \|\| '_append_only'/,
    );
    expect(phaseOneDomainMigration).toMatch(/'generation_records'/);
    expect(generationLifecycleMigration).toMatch(
      /DROP TRIGGER IF EXISTS generation_records_append_only ON generation_records;/,
    );
    expect(generationLifecycleMigration.indexOf('DROP TRIGGER IF EXISTS generation_records_append_only'))
      .toBeLessThan(
        generationLifecycleMigration.indexOf('CREATE TRIGGER generation_records_lifecycle'),
      );
  });

  it('defines the V2 request/result provenance and source-block boundary', () => {
    const parseJob = modelBlock('ParseJob');
    const evidence = modelBlock('KnowledgeEvidence');

    expect(parseJob).toMatch(/requestFingerprint\s+String\?/);
    expect(parseJob).toMatch(/requestSnapshot\s+Json\?/);
    expect(parseJob).toMatch(/resultSnapshot\s+Json\?/);
    expect(parseJob).toMatch(/resultFingerprint\s+String\?/);
    expect(parseJob).toMatch(/businessOutcome\s+ProductEvidenceBusinessOutcome\?/);
    expect(evidence).not.toMatch(/sourceBlockId/);
    expect(productEvidenceV2Migration).toMatch(/CREATE TYPE "ProductEvidenceBusinessOutcome"/);
    expect(productEvidenceV2Migration).toMatch(/parse_jobs_v2_request_key/);
    expect(productEvidenceV2Migration).toMatch(/parse_jobs_v1_identity_key/);
    expect(productEvidenceV2Migration).toMatch(/parse job result snapshot is immutable/);
    expect(productEvidenceV2Migration).toMatch(/legacy V1 parse job cannot be upgraded/);
    expect(productEvidenceV2Migration).toMatch(/UPDATE OF pipeline_version/);
    expect(productEvidenceV2Migration).toMatch(/octet_length\("request_snapshot"::text\) <= 1048576/);
    expect(productEvidenceV2Migration).toMatch(/octet_length\("result_snapshot"::text\) <= 1048576/);
    expect(productEvidenceV2Migration).not.toMatch(/source_block_id/);
  });
});
