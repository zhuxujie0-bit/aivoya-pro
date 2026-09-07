import {
  CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
  computeContentAssetWorkflowManifestFingerprint,
  contentAssetWorkflowManifestSchema,
  type ContentAssetWorkflowArtifact,
  type ContentAssetWorkflowManifest,
} from '@aivoya/contracts'

const slots = [
  ['GENERATED_IMAGE', null],
  ['BROCHURE_SPEC', 'zh-CN'],
  ['BROCHURE_SPEC', 'en-US'],
  ['HTML', 'zh-CN'],
  ['HTML', 'en-US'],
  ['PDF', 'zh-CN'],
  ['PDF', 'en-US'],
] as const

export function buildCanonicalContentAssetManifest(input: Readonly<{
  jobId: string
  workflowVersion: string
  inputFingerprint: string
  artifacts: readonly ContentAssetWorkflowArtifact[]
}>): ContentAssetWorkflowManifest {
  const entries = slots.map(([kind, locale]) => {
    const artifact = input.artifacts.find((candidate) =>
      candidate.kind === kind && candidate.locale === locale
      // Angle companions share the GENERATED_IMAGE kind; the manifest slot is the primary image.
      && (kind !== 'GENERATED_IMAGE' || candidate.artifactKey === 'generated-image'))
    if (!artifact) throw new Error(`CONTENT_ASSET_MANIFEST_SLOT_MISSING:${kind}:${locale ?? 'global'}`)
    return {
      artifactId: artifact.artifactId,
      kind,
      locale,
      contentFingerprint: artifact.contentFingerprint,
    }
  })
  const unsigned = {
    schemaVersion: CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
    jobId: input.jobId,
    workflowVersion: input.workflowVersion,
    inputFingerprint: input.inputFingerprint,
    artifacts: entries,
  }
  return contentAssetWorkflowManifestSchema.parse({
    ...unsigned,
    manifestFingerprint: computeContentAssetWorkflowManifestFingerprint(unsigned),
  })
}
