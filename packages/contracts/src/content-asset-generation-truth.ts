import { z } from 'zod'

/**
 * providerId prefix minted exclusively by the honest local/offline placeholder ports in
 * apps/worker/src/content-assets/runtime/providers.ts (local-placeholder-vision,
 * local-placeholder-image, local-placeholder-copy) — never used by any real vendor provider. This is
 * the single source of truth both sides agree on: providers.ts mints identities with this prefix
 * when (and only when) no paid provider key is configured; everything downstream that needs to know
 * whether a generation was real checks for this prefix rather than re-deriving it from configuration.
 */
export const LOCAL_PLACEHOLDER_PROVIDER_ID_PREFIX = 'local-placeholder-' as const

export function isLocalPlaceholderProviderId(providerId: string | null | undefined): boolean {
  return typeof providerId === 'string' && providerId.startsWith(LOCAL_PLACEHOLDER_PROVIDER_ID_PREFIX)
}

export const CONTENT_ASSET_GENERATION_RESPONSE_SCHEMA_VERSION = 'content-asset-generation-response/1' as const

/**
 * Every reason a content-asset generation's output is not the record of a real, configured paid
 * provider call:
 *  - OFFLINE_FIXTURE / MOCK: FACTORY_TOUR / DIGITAL_HUMAN (apps/worker/src/content-assets/fixed/*)
 *    never call a paid provider at all — the distinction between the two is which fixed asset type,
 *    not how "real" the output is.
 *  - LOCAL_PLACEHOLDER: the brochure pipeline (POSTER / PRODUCT_MANUAL) fell back to a local
 *    no-network placeholder port because no provider key was configured (see providers.ts above).
 *  - PROVIDER_GENERATED is the only value that means a configured paid provider actually produced
 *    the output.
 */
export const contentAssetGenerationTruthLabelSchema = z.enum([
  'PROVIDER_GENERATED',
  'LOCAL_PLACEHOLDER',
  'OFFLINE_FIXTURE',
  'MOCK',
])
export type ContentAssetGenerationTruthLabel = z.infer<typeof contentAssetGenerationTruthLabelSchema>

const NON_REAL_TRUTH_LABELS: ReadonlySet<ContentAssetGenerationTruthLabel> = new Set([
  'LOCAL_PLACEHOLDER', 'OFFLINE_FIXTURE', 'MOCK',
])

const contentAssetGenerationResponseSnapshotSchema = z.object({
  schemaVersion: z.literal(CONTENT_ASSET_GENERATION_RESPONSE_SCHEMA_VERSION),
  truthLabel: contentAssetGenerationTruthLabelSchema,
}).passthrough()

/**
 * Public, two-state signal surfaced on AssetView.currentVersion.generationTruth: whether a
 * materialized content asset was really produced by a configured paid provider, or by any kind of
 * local/offline stand-in. Deliberately coarser than ContentAssetGenerationTruthLabel — a caller
 * checking "can I trust this" only needs the binary answer, not which specific stand-in produced it.
 */
export const assetGenerationTruthSchema = z.enum(['PROVIDER_GENERATED', 'LOCAL_PLACEHOLDER'])
export type AssetGenerationTruth = z.infer<typeof assetGenerationTruthSchema>

/**
 * Derives the two-state signal from the raw providerId values recorded on the
 * ContentAssetWorkflowArtifact rows that actually fed a materialized asset (EVIDENCE_BUNDLE /
 * GENERATED_IMAGE / REGIONAL_COPY — the only artifact kinds the workflow ever writes a providerId
 * for). Any one of them being a local placeholder means the materialized output is not fully the
 * product of configured paid providers, so the whole asset reads as LOCAL_PLACEHOLDER — no partial
 * credit. An empty list (nothing found — should not happen once the workflow has actually succeeded,
 * but this function must never assume success) also resolves to LOCAL_PLACEHOLDER: absence of
 * evidence that a provider ran is not evidence that one did.
 */
export function contentAssetGenerationTruthLabelFromProviderIds(
  providerIds: readonly (string | null | undefined)[],
): AssetGenerationTruth {
  if (providerIds.length === 0) return 'LOCAL_PLACEHOLDER'
  return providerIds.every((providerId) => !isLocalPlaceholderProviderId(providerId))
    ? 'PROVIDER_GENERATED'
    : 'LOCAL_PLACEHOLDER'
}

/**
 * Derives AssetView.currentVersion.generationTruth from a GenerationRecord.responseSnapshot value
 * read back from storage. Purely a read-side projection of a value the worker computed and wrote
 * exactly once, at materialization time (see contentAssetGenerationTruthLabelFromProviderIds above
 * and apps/worker/src/processors/job-runner.ts) — never re-derived from configuration read at
 * display time, and never influenced by anything a caller supplies. An unparseable or missing
 * snapshot (the asset predates this field, or was created through a path that never records a
 * truthLabel at all — e.g. a plain COPY/IMAGE asset from direct upload or the generate-text pipeline)
 * resolves to null (unknown) — never to PROVIDER_GENERATED: unknown provenance must never be
 * presented as real.
 */
export function deriveAssetGenerationTruth(responseSnapshot: unknown): AssetGenerationTruth | null {
  const parsed = contentAssetGenerationResponseSnapshotSchema.safeParse(responseSnapshot)
  if (!parsed.success) return null
  return NON_REAL_TRUTH_LABELS.has(parsed.data.truthLabel) ? 'LOCAL_PLACEHOLDER' : 'PROVIDER_GENERATED'
}
