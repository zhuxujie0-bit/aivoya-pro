import type { NodeConfig } from '@aivoya/config'
import type { UploadView } from '@aivoya/contracts'

import { createContentAssetPipeline, createExistingUploadAdmissionPort } from '../orchestration/index.js'
import { ContentAssetToPdfProcessor } from '../../processors/content-asset-to-pdf.processor.js'
import { createContentAssetInputSource } from './input-source.js'
import { createContentAssetObjectStore } from './object-store.js'
import { createContentAssetPersistence } from './persistence.js'
import { createPuppeteerPdfRenderer, type PuppeteerPdfRenderer } from './pdf-renderer.js'
import { createPosterCompositor } from './poster-compositor.js'
import {
  createContentAssetImageGenerationPort,
  createContentAssetRegionalCopyPort,
  createContentAssetVisionProvider,
} from './providers.js'

/**
 * Production composition of the content-asset upload→PDF pipeline: assembles the DB persistence,
 * S3/MinIO object store, Chromium PDF renderer, the vision/image/copy providers, and the input
 * source into a ContentAssetToPdfProcessor keyed to CONTENT_ASSET_WORKFLOW_JOB_TYPE.
 */
export function createContentAssetWorkflowProcessor(
  config: NodeConfig,
): Readonly<{ processor: ContentAssetToPdfProcessor; pdfRenderer: PuppeteerPdfRenderer }> {
  const objects = createContentAssetObjectStore(config)
  const persistence = createContentAssetPersistence(config)
  const pdfRenderer = createPuppeteerPdfRenderer()

  const admission = createExistingUploadAdmissionPort((uploads: readonly UploadView[]) => ({
    accepted: uploads.map((upload) => ({
      sourceId: upload.id,
      originalName: upload.originalName,
      mimeType: normalizeMime(upload.detectedMimeType ?? upload.declaredMimeType),
      sha256: upload.sha256 ?? '',
      sizeBytes: Number(upload.verifiedSize),
    })),
    rejected: [],
  }))

  // Routed through packages/config (not read from process.env directly here) so a real end-to-end
  // run can be forced to fail closed, rather than silently produce local-placeholder output, by
  // setting CONTENT_ASSET_REQUIRE_PROVIDER=true. Default false keeps offline/test flows unchanged.
  const providerOptions = { requireProvider: config.contentAssets.requireProvider }
  const pipeline = createContentAssetPipeline({
    admission,
    vision: createContentAssetVisionProvider(providerOptions),
    imageGeneration: createContentAssetImageGenerationPort(providerOptions),
    regionalCopy: createContentAssetRegionalCopyPort('content-asset-runtime', providerOptions),
    persistence,
    objects,
    pdfRenderer,
    posterComposer: createPosterCompositor(),
  })

  const processor = new ContentAssetToPdfProcessor({
    source: createContentAssetInputSource(config, objects),
    pipeline,
    completion: persistence,
  })

  return { processor, pdfRenderer }
}

function normalizeMime(mimeType: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp') return mimeType
  return 'image/png'
}
