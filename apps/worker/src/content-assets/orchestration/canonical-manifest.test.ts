import { randomUUID } from 'node:crypto'

import {
  contentAssetWorkflowManifestSchema,
  type ContentAssetWorkflowArtifact,
} from '@aivoya/contracts'
import { expect, test } from 'vitest'

import { buildCanonicalContentAssetManifest } from './canonical-manifest.js'

const jobId = randomUUID()
const sha = (letter: string) => letter.repeat(64)

test('builds only the canonical seven-slot manifest without storage or download references', () => {
  const artifacts = [
    artifact('GENERATED_IMAGE', null, '1'),
    artifact('BROCHURE_SPEC', 'zh-CN', '2'),
    artifact('BROCHURE_SPEC', 'en-US', '3'),
    artifact('HTML', 'zh-CN', '4'),
    artifact('HTML', 'en-US', '5'),
    artifact('PDF', 'zh-CN', '6'),
    artifact('PDF', 'en-US', '7'),
  ]

  const manifest = buildCanonicalContentAssetManifest({
    jobId,
    workflowVersion: 'content-asset-workflow/1',
    inputFingerprint: sha('8'),
    artifacts,
  })

  expect(() => contentAssetWorkflowManifestSchema.parse(manifest)).not.toThrow()
  expect(manifest.artifacts).toHaveLength(7)
  expect(JSON.stringify(manifest)).not.toMatch(/storageKey|objectKey|downloadRef|contentRef|prompt/iu)
})

function artifact(
  kind: 'GENERATED_IMAGE' | 'BROCHURE_SPEC' | 'HTML' | 'PDF',
  locale: 'zh-CN' | 'en-US' | null,
  letter: string,
): ContentAssetWorkflowArtifact {
  return {
    artifactId: randomUUID(),
    jobId,
    artifactKey: kind === 'GENERATED_IMAGE' ? 'generated-image' : `${kind.toLowerCase()}:${locale ?? 'global'}`,
    kind,
    locale,
    checkpointStep: kind === 'GENERATED_IMAGE'
      ? 'IMAGE_GENERATION'
      : `${kind}_${locale === 'zh-CN' ? 'ZH_CN' : 'EN_US'}` as ContentAssetWorkflowArtifact['checkpointStep'],
    schemaVersion: `${kind.toLowerCase()}/1`,
    artifactVersion: '1',
    contentFingerprint: sha(letter),
    sha256: sha(letter),
    filename: `${kind.toLowerCase()}.bin`,
    mimeType: 'application/octet-stream',
    byteSize: '1',
    storageProvider: 'fixture',
    objectKey: `private/${kind.toLowerCase()}`,
    uploadId: null,
    provenance: {
      providerId: kind === 'GENERATED_IMAGE' ? 'aivo-internal' : null,
      modelId: kind === 'GENERATED_IMAGE' ? 'gpt-image-2' : null,
      modelVersion: kind === 'GENERATED_IMAGE' ? '2026-08-01' : null,
      profileVersion: kind === 'GENERATED_IMAGE' ? 'r9/1' : null,
      templateVersion: kind === 'GENERATED_IMAGE' ? null : 'light/1',
      promptFingerprint: kind === 'GENERATED_IMAGE' ? sha('f') : null,
    },
    sources: [],
    createdAt: '2026-08-24T00:00:00.000Z',
  }
}
