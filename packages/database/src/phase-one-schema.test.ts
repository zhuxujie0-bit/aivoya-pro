import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const prismaSchema = readFileSync(
  new URL('../prisma/schema.prisma', import.meta.url),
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
});
