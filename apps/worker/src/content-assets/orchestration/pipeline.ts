import { createHash } from 'node:crypto'

import {
  CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
  contentAssetRegionalCopyInputSchema,
  contentAssetRegionalCopySchema,
  contentAssetStageOneReviewSchema,
  type ContentAssetBrochurePair,
  type ContentAssetBrochureSpec,
  type ContentAssetRegionalCopy,
  type ContentAssetRegionalCopyInput,
  type ContentAssetRegionalCopyLocale,
  type ContentAssetStageOneReview,
  type ContentAssetWorkflowArtifact,
  type ContentAssetWorkflowArtifactProvenance,
  type ContentAssetWorkflowArtifactSource,
  type ContentAssetWorkflowCheckpoint,
  type ContentAssetWorkflowCheckpointStep,
} from '@aivoya/contracts'

import { renderContentAssetBrochureHtml } from '../../generation/content-asset-brochure.js'
import { composeContentAssetBrochurePair } from './brochure-spec.js'
import { buildCanonicalContentAssetManifest } from './canonical-manifest.js'
import {
  ContentAssetPipelineExecutionError,
  runPaidProviderStage,
} from './paid-provider-stage.js'
import type {
  AdmittedContentAssetUpload,
  AppendContentAssetWorkflowArtifactInput,
  ContentAssetPipelineDependencies,
  ContentAssetPipelineFailed,
  ContentAssetPipelineInput,
  ContentAssetPipelineResult,
  ContentAssetProviderIdentity,
  ContentAssetWorkflowExecution,
  PersistedGeneratedImage,
} from './types.js'

const LOCALES = ['zh-CN', 'en-US'] as const
const hashPattern = /^[a-f0-9]{64}$/u

export function createContentAssetPipeline(dependencies: ContentAssetPipelineDependencies) {
  return {
    async run(
      input: ContentAssetPipelineInput,
      options: Readonly<{ signal?: AbortSignal }> = {},
    ): Promise<ContentAssetPipelineResult> {
      validateInput(input)
      const signal = options.signal ?? new AbortController().signal
      const execution = executionFrom(input)
      const admitted = canonicalAdmission(await dependencies.admission.admit(input.uploads))
      if (admitted.accepted.length < 1) return failure('EVIDENCE', 'CONTENT_ASSET_ADMISSION_EMPTY', false)

      try {
        const reviewResult = await stageBoundary('EVIDENCE', async () =>
          await runEvidenceStage(dependencies, input, execution, admitted.accepted, signal))
        if (reviewResult.status === 'FAILED') return { ...reviewResult, failedStage: 'EVIDENCE' }
        const review = reviewResult.value
        if (review.productProfile.productName.state !== 'OBSERVED'
          || review.productProfile.category.state !== 'OBSERVED') {
          return {
            status: 'REVIEW_REQUIRED',
            failedStage: 'EVIDENCE',
            errorCode: 'CONTENT_ASSET_IDENTITY_REVIEW_REQUIRED',
            retryable: false,
          }
        }

        const imageResult = await stageBoundary('IMAGE_GENERATION', async () => await runImageStage(
          dependencies, input, execution, admitted.accepted, review, signal,
        ))
        if (imageResult.status === 'FAILED') return { ...imageResult, failedStage: 'IMAGE_GENERATION' }
        const generatedImage = imageResult.value

        const copies = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetRegionalCopy>
        for (const locale of LOCALES) {
          const step = copyStep(locale)
          const result = await stageBoundary(step, async () => await runCopyStage(
            dependencies, input, execution, locale, review, signal,
          ))
          if (result.status === 'FAILED') return { ...result, failedStage: step }
          copies[locale] = result.value
        }

        let pair: ContentAssetBrochurePair
        try {
          pair = composeContentAssetBrochurePair({
            copies: [copies['zh-CN'], copies['en-US']],
            generatedImage,
            uploadedFallback: admitted.accepted[0]!.artifact,
          })
        } catch {
          return failure('BROCHURE_SPEC_ZH_CN', 'CONTENT_ASSET_BROCHURE_FACT_DRIFT', false)
        }

        const specs = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetWorkflowArtifact>
        for (const locale of LOCALES) {
          const spec = required(pair.specs.find((candidate) => candidate.locale === locale), `${locale} spec`)
          const result = await stageBoundary(specStep(locale), async () => await runSpecStage(
            dependencies, input, execution, locale, spec, copies[locale], generatedImage, signal,
          ))
          if (result.status === 'FAILED') return { ...result, failedStage: specStep(locale) }
          specs[locale] = result.value
        }

        let generatedBytes: string
        try {
          generatedBytes = await controlledImageDataUri(dependencies, generatedImage, signal)
        } catch (error) {
          return failure(
            'HTML_ZH_CN',
            safeError(error, 'CONTENT_ASSET_IMAGE_LOAD_FAILED'),
            error instanceof ContentAssetPipelineExecutionError ? error.retryable : false,
          )
        }
        const htmlArtifacts = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetWorkflowArtifact>
        for (const locale of LOCALES) {
          const result = await stageBoundary(htmlStep(locale), async () => await runHtmlStage(
            dependencies, input, execution, locale, pair, specs[locale], generatedImage,
            generatedBytes, signal,
          ))
          if (result.status === 'FAILED') return { ...result, failedStage: htmlStep(locale) }
          htmlArtifacts[locale] = result.value
        }

        const pdfArtifacts = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetWorkflowArtifact>
        for (const locale of LOCALES) {
          const result = await stageBoundary(pdfStep(locale), async () => await runPdfStage(
            dependencies, input, execution, locale, htmlArtifacts[locale], signal,
          ))
          if (result.status === 'FAILED') return { ...result, failedStage: pdfStep(locale) }
          pdfArtifacts[locale] = result.value
        }

        const manifestResult = await stageBoundary('MANIFEST', async () =>
          await runManifestStage(dependencies, input, execution, signal))
        if (manifestResult.status === 'FAILED') return { ...manifestResult, failedStage: 'MANIFEST' }
        return { status: 'SUCCEEDED', manifest: manifestResult.value }
      } catch {
        return failure('EVIDENCE', 'CONTENT_ASSET_PIPELINE_UNEXPECTED', false)
      }
    },
  }
}

async function runEvidenceStage(
  dependencies: ContentAssetPipelineDependencies,
  _input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  uploads: readonly AdmittedContentAssetUpload[],
  signal: AbortSignal,
) {
  const imageBytes = await Promise.all(uploads.map(async ({ source, artifact }) => ({
    artifactId: artifact.artifactId,
    mimeType: source.mimeType,
    sha256: source.sha256,
    bytes: await readObject(dependencies, artifact, signal),
  })))
  const request = { sources: uploads.map(({ source }) => source), imageBytes }
  const stageInputFingerprint = hashCanonical({
    sources: uploads.map(({ source, artifact }) => ({
      artifactId: artifact.artifactId,
      sourceId: source.sourceId,
      sha256: source.sha256,
      width: source.width,
      height: source.height,
    })),
    provider: dependencies.vision.identity,
  })
  const requestKeyHash = hashCanonical({ stageInputFingerprint, provider: dependencies.vision.identity })
  return await runPaidProviderStage({
    execution,
    step: 'EVIDENCE',
    inputFingerprint: stageInputFingerprint,
    providerIdentity: checkpointIdentity(dependencies.vision.identity, requestKeyHash),
    requestKeyHash,
    request,
    signal,
    persistence: dependencies.persistence,
    provider: dependencies.vision,
    loadPersisted: async () => await loadReview(dependencies, execution, signal),
    persistOutput: async (review) => {
      const parsed = contentAssetStageOneReviewSchema.parse(review)
      const evidence = await writeJsonArtifact(dependencies, execution, {
        artifactKey: 'evidence-bundle',
        kind: 'EVIDENCE_BUNDLE',
        locale: null,
        checkpointStep: 'EVIDENCE',
        schemaVersion: parsed.schemaVersion,
        contentFingerprint: hashCanonical(parsed.evidenceBundle),
        filename: 'evidence-bundle.json',
        value: parsed,
        provenance: provenanceFrom(dependencies.vision.identity),
        sources: uploads.map(({ artifact }) => sourceLink(artifact, 'INPUT')),
      })
      await writeJsonArtifact(dependencies, execution, {
        artifactKey: 'product-profile',
        kind: 'PRODUCT_PROFILE',
        locale: null,
        checkpointStep: 'EVIDENCE',
        schemaVersion: parsed.productProfile.schemaVersion,
        contentFingerprint: hashCanonical({
          productProfile: parsed.productProfile,
          readiness: parsed.readiness,
        }),
        filename: 'product-profile.json',
        value: { productProfile: parsed.productProfile, readiness: parsed.readiness },
        provenance: emptyProvenance(),
        sources: [sourceLink(evidence, 'EVIDENCE')],
      })
      return { value: parsed, outputFingerprint: parsed.semanticOutputFingerprint }
    },
  })
}

async function runImageStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  uploads: readonly AdmittedContentAssetUpload[],
  review: ContentAssetStageOneReview,
  signal: AbortSignal,
) {
  if (input.imageGeneration.providerProfileVersion !== dependencies.imageGeneration.identity.profileVersion) {
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_IMAGE_PROFILE_MISMATCH', retryable: false }
  }
  const selected = uploads.slice(0, 5)
  const references = await Promise.all(selected.map(async ({ source, artifact }) => ({
    artifactId: artifact.artifactId,
    mimeType: source.mimeType,
    sha256: source.sha256,
    bytes: await readObject(dependencies, artifact, signal),
  })))
  const request = {
    sourceProfileFingerprint: review.semanticOutputFingerprint,
    prompt: input.imageGeneration.prompt,
    promptProfileVersion: input.imageGeneration.promptProfileVersion,
    references,
  }
  const imageIdentity = {
    ...dependencies.imageGeneration.identity,
    promptFingerprint: sha256Hex(input.imageGeneration.prompt),
  }
  const stageInputFingerprint = hashCanonical({
    sourceProfileFingerprint: review.semanticOutputFingerprint,
    promptFingerprint: sha256Hex(input.imageGeneration.prompt),
    promptProfileVersion: input.imageGeneration.promptProfileVersion,
    references: references.map(({ artifactId, mimeType, sha256 }) => ({ artifactId, mimeType, sha256 })),
    provider: imageIdentity,
  })
  const requestKeyHash = hashCanonical({ stageInputFingerprint, provider: imageIdentity })
  return await runPaidProviderStage({
    execution,
    step: 'IMAGE_GENERATION',
    inputFingerprint: stageInputFingerprint,
    providerIdentity: checkpointIdentity(imageIdentity, requestKeyHash),
    requestKeyHash,
    request,
    signal,
    persistence: dependencies.persistence,
    provider: dependencies.imageGeneration,
    loadPersisted: async () => await loadArtifactWithFingerprint(
      dependencies, execution, 'generated-image',
    ),
    persistOutput: async (image: PersistedGeneratedImage) => {
      const profile = required(
        await findArtifact(dependencies, execution, 'product-profile'),
        'product profile',
      )
      // Identity closure gate: the generated image is what actually gets attached and sent, so it
      // must depict the product the workflow identified. A vision hallucination in the EVIDENCE
      // stage (or an image-gen fallback drifting to a different source) otherwise ships a mismatched
      // photo (e.g. a bag under a "security camera" profile). Verify before persisting so a clear
      // mismatch fails IMAGE_GENERATION with no orphaned artifact; an unavailable/unsure verifier is
      // fail-open (INCONCLUSIVE) to avoid blocking the whole line on a transient vision outage.
      const verdict = await dependencies.imageConsistency.verify({
        imageBytes: image.bytes,
        mimeType: image.mimeType,
        productName: review.productProfile.productName.state === 'OBSERVED'
          ? review.productProfile.productName.value : '',
        category: review.productProfile.category.state === 'OBSERVED'
          ? review.productProfile.category.value : '',
        signal,
      })
      if (verdict.decision === 'INCONSISTENT') {
        throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_IMAGE_PROFILE_INCONSISTENT', false)
      }
      const artifact = await writeBinaryArtifact(dependencies, execution, {
        artifactKey: 'generated-image',
        kind: 'GENERATED_IMAGE',
        locale: null,
        checkpointStep: 'IMAGE_GENERATION',
        schemaVersion: 'content-asset-generated-image/1',
        filename: 'generated-image.png',
        mimeType: image.mimeType,
        content: image.bytes,
        provenance: provenanceFrom(imageIdentity),
        sources: [
          ...selected.map(({ artifact }) => sourceLink(artifact, 'INPUT')),
          sourceLink(profile, 'EVIDENCE'),
        ],
      })
      return { value: artifact, outputFingerprint: artifact.contentFingerprint }
    },
  })
}

async function runCopyStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  locale: ContentAssetRegionalCopyLocale,
  review: ContentAssetStageOneReview,
  signal: AbortSignal,
) {
  if (input.regionalCopy.modelProfileVersion !== dependencies.regionalCopy.identity.profileVersion) {
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_COPY_PROFILE_MISMATCH', retryable: false }
  }
  const request = regionalCopyInput(input, review, locale)
  const copyIdentity = {
    ...dependencies.regionalCopy.identity,
    promptFingerprint: hashCanonical({
      locale,
      promptProfileVersion: input.regionalCopy.promptProfileVersion,
      request,
    }),
  }
  const stageInputFingerprint = hashCanonical(request)
  const requestKeyHash = hashCanonical({ stageInputFingerprint, provider: copyIdentity })
  return await runPaidProviderStage({
    execution,
    step: copyStep(locale),
    inputFingerprint: stageInputFingerprint,
    providerIdentity: checkpointIdentity(copyIdentity, requestKeyHash),
    requestKeyHash,
    request,
    signal,
    persistence: dependencies.persistence,
    provider: dependencies.regionalCopy,
    loadPersisted: async () => await loadJsonArtifactWithFingerprint<ContentAssetRegionalCopy>(
      dependencies, execution, copyArtifactKey(locale), signal, contentAssetRegionalCopySchema.parse,
    ),
    persistOutput: async (copy) => {
      const parsed = contentAssetRegionalCopySchema.parse(copy)
      const profile = required(await findArtifact(dependencies, execution, 'product-profile'), 'product profile')
      const artifact = await writeJsonArtifact(dependencies, execution, {
        artifactKey: copyArtifactKey(locale),
        kind: 'REGIONAL_COPY',
        locale,
        checkpointStep: copyStep(locale),
        schemaVersion: parsed.schemaVersion,
        contentFingerprint: parsed.semanticOutputFingerprint,
        filename: `regional-copy-${locale}.json`,
        value: parsed,
        provenance: provenanceFrom(copyIdentity),
        sources: [sourceLink(profile, 'EVIDENCE')],
      })
      return { value: parsed, outputFingerprint: artifact.contentFingerprint }
    },
  })
}

async function runSpecStage(
  dependencies: ContentAssetPipelineDependencies,
  _input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  locale: ContentAssetRegionalCopyLocale,
  spec: ContentAssetBrochureSpec,
  copy: ContentAssetRegionalCopy,
  image: ContentAssetWorkflowArtifact,
  signal: AbortSignal,
) {
  return await runDeterministicArtifactStage(dependencies, execution, {
    step: specStep(locale),
    inputFingerprint: hashCanonical({ spec, templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION }),
    artifactKey: specArtifactKey(locale),
    signal,
    retryableOnFailure: false,
    produce: async () => {
      const copyArtifact = required(await findArtifact(dependencies, execution, copyArtifactKey(locale)), 'copy artifact')
      return await writeJsonArtifact(dependencies, execution, {
        artifactKey: specArtifactKey(locale),
        kind: 'BROCHURE_SPEC',
        locale,
        checkpointStep: specStep(locale),
        schemaVersion: spec.schemaVersion,
        contentFingerprint: spec.specFingerprint,
        filename: `brochure-${locale}.spec.json`,
        value: spec,
        provenance: templateProvenance(),
        sources: [sourceLink(copyArtifact, 'DERIVED_FROM'), sourceLink(image, 'DERIVED_FROM')],
      })
    },
  })
}

async function runHtmlStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  locale: ContentAssetRegionalCopyLocale,
  pair: ContentAssetBrochurePair,
  specArtifact: ContentAssetWorkflowArtifact,
  image: ContentAssetWorkflowArtifact,
  imageDataUri: string,
  signal: AbortSignal,
) {
  const spec = required(pair.specs.find((candidate) => candidate.locale === locale), `${locale} spec`)
  return await runDeterministicArtifactStage(dependencies, execution, {
    step: htmlStep(locale),
    inputFingerprint: hashCanonical({ specFingerprint: spec.specFingerprint, image: image.contentFingerprint }),
    artifactKey: htmlArtifactKey(locale),
    signal,
    retryableOnFailure: true,
    produce: async () => {
      const rendered = renderContentAssetBrochureHtml(
        spec,
        new Map([[image.artifactId, imageDataUri]]),
      )
      if (rendered.imageDecisions.some(({ selectedRole, assetId, fallbackUsed }) =>
        selectedRole !== 'GENERATED' || assetId !== image.artifactId || fallbackUsed)) {
        throw new Error('CONTENT_ASSET_GENERATED_IMAGE_CLOSURE_FAILED')
      }
      return await writeTextArtifact(dependencies, execution, {
        artifactKey: htmlArtifactKey(locale),
        kind: 'HTML',
        locale,
        checkpointStep: htmlStep(locale),
        schemaVersion: 'content-asset-html/1',
        contentFingerprint: rendered.htmlFingerprint,
        filename: `brochure-${locale}.html`,
        mimeType: 'text/html; charset=utf-8',
        content: rendered.html,
        provenance: templateProvenance(),
        sources: [sourceLink(specArtifact, 'RENDERED_FROM'), sourceLink(image, 'RENDERED_FROM')],
      })
    },
  })
}

async function runPdfStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  locale: ContentAssetRegionalCopyLocale,
  htmlArtifact: ContentAssetWorkflowArtifact,
  signal: AbortSignal,
) {
  return await runDeterministicArtifactStage(dependencies, execution, {
    step: pdfStep(locale),
    inputFingerprint: hashCanonical({ html: htmlArtifact.contentFingerprint, template: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION }),
    artifactKey: pdfArtifactKey(locale),
    signal,
    retryableOnFailure: true,
    produce: async () => {
      const html = Buffer.from(await readObject(dependencies, htmlArtifact, signal)).toString('utf8')
      const bytes = await dependencies.pdfRenderer.render({ locale, html, signal })
      if (bytes.byteLength < 5 || Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') {
        throw new Error('CONTENT_ASSET_PDF_INVALID')
      }
      return await writeBinaryArtifact(dependencies, execution, {
        artifactKey: pdfArtifactKey(locale),
        kind: 'PDF',
        locale,
        checkpointStep: pdfStep(locale),
        schemaVersion: 'content-asset-pdf/1',
        filename: `brochure-${locale}.pdf`,
        mimeType: 'application/pdf',
        content: bytes,
        provenance: templateProvenance(),
        sources: [sourceLink(htmlArtifact, 'RENDERED_FROM')],
      })
    },
  })
}

async function runManifestStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  signal: AbortSignal,
) {
  const artifacts = await readArtifacts(dependencies, execution)
  const manifest = buildCanonicalContentAssetManifest({
    jobId: input.jobId,
    workflowVersion: input.workflowVersion,
    inputFingerprint: input.inputFingerprint,
    artifacts,
  })
  const result = await runDeterministicArtifactStage(dependencies, execution, {
    step: 'MANIFEST',
    inputFingerprint: manifest.manifestFingerprint,
    artifactKey: 'manifest',
    signal,
    retryableOnFailure: true,
    produce: async () => await writeJsonArtifact(dependencies, execution, {
      artifactKey: 'manifest',
      kind: 'MANIFEST',
      locale: null,
      checkpointStep: 'MANIFEST',
      schemaVersion: manifest.schemaVersion,
      contentFingerprint: manifest.manifestFingerprint,
      filename: 'content-asset-manifest.json',
      value: manifest,
      provenance: emptyProvenance(),
      sources: manifest.artifacts.map((entry) => ({
        sourceArtifactId: entry.artifactId,
        role: 'DERIVED_FROM',
        sourceFingerprint: entry.contentFingerprint,
      })),
    }),
  })
  if (result.status === 'FAILED') return result
  return { status: 'SUCCEEDED' as const, value: manifest }
}

async function runDeterministicArtifactStage(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  options: Readonly<{
    step: ContentAssetWorkflowCheckpointStep
    inputFingerprint: string
    artifactKey: string
    signal: AbortSignal
    retryableOnFailure: boolean
    produce(): Promise<ContentAssetWorkflowArtifact>
  }>,
) {
  let existingCheckpoint: ContentAssetWorkflowCheckpoint
  try {
    existingCheckpoint = await dependencies.persistence.getCheckpoint({
      tenantId: execution.tenantId,
      jobId: execution.jobId,
      step: options.step,
    })
  } catch {
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_CHECKPOINT_READ_FAILED', retryable: true }
  }
  if (existingCheckpoint.status === 'SUCCEEDED') {
    const artifact = await findArtifact(dependencies, execution, options.artifactKey)
    return artifact
      ? { status: 'SUCCEEDED' as const, value: artifact }
      : { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_ARTIFACT_MISSING', retryable: false }
  }
  let started
  try {
    started = await dependencies.persistence.startCheckpoint({
      ...execution,
      step: options.step,
      inputFingerprint: options.inputFingerprint,
      provider: null,
    })
  } catch {
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_CHECKPOINT_START_FAILED', retryable: true }
  }
  const replay = await findArtifact(dependencies, execution, options.artifactKey)
  let artifact: ContentAssetWorkflowArtifact
  if (replay) {
    artifact = replay
  } else {
    try {
      artifact = await options.produce()
    } catch (error) {
      const classified = classifyDeterministicError(error, options.retryableOnFailure)
      try {
        await dependencies.persistence.failCheckpoint({
          ...execution,
          step: options.step,
          expectedResourceVersion: started.checkpoint.resourceVersion,
          failureCode: classified.errorCode,
        })
      } catch {
        return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', retryable: true }
      }
      return { status: 'FAILED' as const, ...classified }
    }
  }
  try {
    await dependencies.persistence.completeCheckpoint({
      ...execution,
      step: options.step,
      expectedResourceVersion: started.checkpoint.resourceVersion,
      outputFingerprint: artifact.contentFingerprint,
    })
  } catch {
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', retryable: true }
  }
  return { status: 'SUCCEEDED' as const, value: artifact }
}

type ArtifactDraft = Readonly<{
  artifactKey: AppendContentAssetWorkflowArtifactInput['artifactKey']
  kind: AppendContentAssetWorkflowArtifactInput['kind']
  locale: AppendContentAssetWorkflowArtifactInput['locale']
  checkpointStep: AppendContentAssetWorkflowArtifactInput['checkpointStep']
  schemaVersion: AppendContentAssetWorkflowArtifactInput['schemaVersion']
  contentFingerprint?: AppendContentAssetWorkflowArtifactInput['contentFingerprint']
  filename: AppendContentAssetWorkflowArtifactInput['filename']
  mimeType?: AppendContentAssetWorkflowArtifactInput['mimeType']
  provenance: ContentAssetWorkflowArtifactProvenance
  sources: AppendContentAssetWorkflowArtifactInput['sources']
}>

async function writeJsonArtifact(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  input: ArtifactDraft & Readonly<{ value: unknown }>,
): Promise<ContentAssetWorkflowArtifact> {
  const bytes = Buffer.from(`${JSON.stringify(canonicalValue(input.value), null, 2)}\n`, 'utf8')
  return await writeArtifact(dependencies, execution, input, bytes, 'application/json')
}

async function writeTextArtifact(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  input: ArtifactDraft & Readonly<{ content: string }>,
): Promise<ContentAssetWorkflowArtifact> {
  return await writeArtifact(
    dependencies, execution, input, Buffer.from(input.content, 'utf8'), input.mimeType ?? 'text/plain',
  )
}

async function writeBinaryArtifact(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  input: ArtifactDraft & Readonly<{ content: Uint8Array }>,
): Promise<ContentAssetWorkflowArtifact> {
  return await writeArtifact(
    dependencies, execution, input, input.content, input.mimeType ?? 'application/octet-stream',
  )
}

async function writeArtifact(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  input: ArtifactDraft,
  content: Uint8Array,
  mimeType: string,
): Promise<ContentAssetWorkflowArtifact> {
  let stored
  try {
    stored = await dependencies.objects.put({ execution, artifactKey: input.artifactKey, content, mimeType })
  } catch {
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_OBJECT_STORE_FAILED', true)
  }
  try {
    return await dependencies.persistence.appendArtifact({
      ...execution,
      artifactId: deterministicUuid(`${execution.jobId}:${input.artifactKey}:1`),
      artifactKey: input.artifactKey,
      kind: input.kind,
      locale: input.locale,
      checkpointStep: input.checkpointStep,
      schemaVersion: input.schemaVersion,
      artifactVersion: '1',
      contentFingerprint: input.contentFingerprint ?? stored.sha256,
      sha256: stored.sha256,
      filename: input.filename,
      mimeType,
      byteSize: stored.byteSize,
      storageProvider: stored.storageProvider,
      objectKey: stored.objectKey,
      uploadId: null,
      providerId: input.provenance.providerId,
      modelId: input.provenance.modelId,
      modelVersion: input.provenance.modelVersion,
      profileVersion: input.provenance.profileVersion,
      templateVersion: input.provenance.templateVersion,
      promptFingerprint: input.provenance.promptFingerprint,
      sources: input.sources,
    })
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    throw new ContentAssetPipelineExecutionError(
      code.includes('CONFLICT') ? 'CONTENT_ASSET_ARTIFACT_CONFLICT' : 'CONTENT_ASSET_ARTIFACT_WRITE_FAILED',
      !code.includes('CONFLICT'),
    )
  }
}

async function loadReview(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  signal: AbortSignal,
) {
  const artifact = await findArtifact(dependencies, execution, 'evidence-bundle')
  if (!artifact) return undefined
  const review = contentAssetStageOneReviewSchema.parse(await readJson(dependencies, artifact, signal))
  let profile = await findArtifact(dependencies, execution, 'product-profile')
  if (!profile) {
    profile = await writeJsonArtifact(dependencies, execution, {
      artifactKey: 'product-profile',
      kind: 'PRODUCT_PROFILE',
      locale: null,
      checkpointStep: 'EVIDENCE',
      schemaVersion: review.productProfile.schemaVersion,
      contentFingerprint: hashCanonical({ productProfile: review.productProfile, readiness: review.readiness }),
      filename: 'product-profile.json',
      value: { productProfile: review.productProfile, readiness: review.readiness },
      provenance: emptyProvenance(),
      sources: [sourceLink(artifact, 'EVIDENCE')],
    })
  }
  return { value: review, outputFingerprint: review.semanticOutputFingerprint }
}

async function loadArtifactWithFingerprint(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  artifactKey: string,
) {
  const artifact = await findArtifact(dependencies, execution, artifactKey)
  return artifact ? { value: artifact, outputFingerprint: artifact.contentFingerprint } : undefined
}

async function loadJsonArtifactWithFingerprint<T>(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  artifactKey: string,
  signal: AbortSignal,
  parse: (value: unknown) => T,
) {
  const artifact = await findArtifact(dependencies, execution, artifactKey)
  if (!artifact) return undefined
  return {
    value: parse(await readJson(dependencies, artifact, signal)),
    outputFingerprint: artifact.contentFingerprint,
  }
}

async function findArtifact(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  artifactKey: string,
): Promise<ContentAssetWorkflowArtifact | undefined> {
  return (await readArtifacts(dependencies, execution))
    .find((artifact) => artifact.artifactKey === artifactKey)
}

async function readArtifacts(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
): Promise<readonly ContentAssetWorkflowArtifact[]> {
  try {
    return await dependencies.persistence.getArtifacts(execution)
  } catch (error) {
    if (error instanceof ContentAssetPipelineExecutionError) throw error
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_ARTIFACT_READ_FAILED', true)
  }
}

async function readJson(
  dependencies: ContentAssetPipelineDependencies,
  artifact: ContentAssetWorkflowArtifact,
  signal: AbortSignal,
): Promise<unknown> {
  return JSON.parse(Buffer.from(await readObject(dependencies, artifact, signal)).toString('utf8'))
}

async function controlledImageDataUri(
  dependencies: ContentAssetPipelineDependencies,
  artifact: ContentAssetWorkflowArtifact,
  signal: AbortSignal,
): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(artifact.mimeType)) {
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_IMAGE_TYPE_UNSUPPORTED', false)
  }
  const bytes = await readObject(dependencies, artifact, signal)
  if (bytes.byteLength < 1) throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_IMAGE_EMPTY', false)
  return `data:${artifact.mimeType};base64,${Buffer.from(bytes).toString('base64')}`
}

function regionalCopyInput(
  input: ContentAssetPipelineInput,
  review: ContentAssetStageOneReview,
  locale: ContentAssetRegionalCopyLocale,
): ContentAssetRegionalCopyInput {
  return contentAssetRegionalCopyInputSchema.parse({
    schemaVersion: 'content-asset-regional-copy-input/1',
    locale,
    profileReviewStatus: 'PENDING_REVIEW',
    sourceProfileFingerprint: review.semanticOutputFingerprint,
    regionProfileVersion: input.regionalCopy.regionProfileVersions[locale],
    ...(input.regionalCopy.companyVoiceVersion
      ? { companyVoiceVersion: input.regionalCopy.companyVoiceVersion }
      : {}),
    promptProfileVersion: input.regionalCopy.promptProfileVersion,
    modelProfileVersion: input.regionalCopy.modelProfileVersion,
    productProfile: review.productProfile,
    evidenceRefs: review.evidenceBundle.evidenceBlocks.map(({ evidenceBlockId, category, publicUse }) => ({
      evidenceBlockId, category, publicUse,
    })),
    immutableFacts: observedFacts(review),
  })
}

function observedFacts(review: ContentAssetStageOneReview) {
  const facts: Array<{ factId: string; value: string; evidenceBlockIds: string[] }> = []
  if (review.productProfile.productName.state === 'OBSERVED') {
    facts.push({ factId: 'product-name', value: review.productProfile.productName.value,
      evidenceBlockIds: [...review.productProfile.productName.evidenceBlockIds] })
  }
  if (review.productProfile.category.state === 'OBSERVED') {
    facts.push({ factId: 'product-category', value: review.productProfile.category.value,
      evidenceBlockIds: [...review.productProfile.category.evidenceBlockIds] })
  }
  for (const feature of review.productProfile.visibleFeatures) {
    facts.push({
      factId: `visible-feature-${hashCanonical({ value: feature.value,
        evidenceBlockIds: [...feature.evidenceBlockIds].sort() }).slice(0, 12)}`,
      value: feature.value,
      evidenceBlockIds: [...feature.evidenceBlockIds],
    })
  }
  return facts
}

function canonicalAdmission(result: Awaited<ReturnType<ContentAssetPipelineDependencies['admission']['admit']>>) {
  return {
    accepted: [...result.accepted].sort((left, right) =>
      left.source.sourceId.localeCompare(right.source.sourceId)),
    rejected: [...result.rejected].sort((left, right) => left.sourceId.localeCompare(right.sourceId)),
  }
}

function executionFrom(input: ContentAssetPipelineInput): ContentAssetWorkflowExecution {
  return { tenantId: input.tenantId, jobId: input.jobId, jobGeneration: input.jobGeneration,
    attemptNumber: input.attemptNumber }
}

function checkpointIdentity(
  identity: ContentAssetProviderIdentity,
  providerRequestKeyHash: string,
) {
  return { ...identity, providerRequestKeyHash }
}

function provenanceFrom(identity: ContentAssetProviderIdentity): ContentAssetWorkflowArtifactProvenance {
  return {
    providerId: identity.providerId,
    modelId: identity.modelId,
    modelVersion: identity.modelVersion,
    profileVersion: identity.profileVersion,
    templateVersion: identity.templateVersion,
    promptFingerprint: identity.promptFingerprint,
  }
}

function templateProvenance(): ContentAssetWorkflowArtifactProvenance {
  return { ...emptyProvenance(), templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION }
}

function emptyProvenance(): ContentAssetWorkflowArtifactProvenance {
  return { providerId: null, modelId: null, modelVersion: null, profileVersion: null,
    templateVersion: null, promptFingerprint: null }
}

function sourceLink(
  artifact: ContentAssetWorkflowArtifact,
  role: ContentAssetWorkflowArtifactSource['role'],
): ContentAssetWorkflowArtifactSource {
  return { sourceArtifactId: artifact.artifactId, role, sourceFingerprint: artifact.contentFingerprint }
}

function classifyDeterministicError(error: unknown, retryableDefault: boolean) {
  if (error instanceof ContentAssetPipelineExecutionError) {
    return { errorCode: error.code, retryable: error.retryable }
  }
  const message = error instanceof Error ? error.message : ''
  const deterministic = /DRIFT|INVALID|CLOSURE|MISSING|UNSUPPORTED/u.test(message)
  return {
    errorCode: /^[A-Z0-9_:-]{1,100}$/u.test(message)
      ? message
      : retryableDefault ? 'CONTENT_ASSET_RENDER_FAILED' : 'CONTENT_ASSET_SPEC_INVALID',
    retryable: deterministic ? false : retryableDefault,
  }
}

function failure(
  failedStage: ContentAssetWorkflowCheckpointStep,
  errorCode: string,
  retryable: boolean,
): ContentAssetPipelineFailed {
  return { status: 'FAILED', failedStage, errorCode, retryable }
}

async function stageBoundary<T>(
  _step: ContentAssetWorkflowCheckpointStep,
  action: () => Promise<
    | Readonly<{ status: 'SUCCEEDED'; value: T }>
    | Readonly<{ status: 'FAILED'; errorCode: string; retryable: boolean }>
  >,
) {
  try {
    return await action()
  } catch (error) {
    if (error instanceof ContentAssetPipelineExecutionError) {
      return { status: 'FAILED' as const, errorCode: error.code, retryable: error.retryable }
    }
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_STAGE_UNEXPECTED', retryable: false }
  }
}

function safeError(error: unknown, fallback: string): string {
  if (error instanceof ContentAssetPipelineExecutionError) return error.code
  const message = error instanceof Error ? error.message : ''
  return /^[A-Z0-9_:-]{1,100}$/u.test(message) ? message : fallback
}

async function readObject(
  dependencies: ContentAssetPipelineDependencies,
  artifact: ContentAssetWorkflowArtifact,
  signal: AbortSignal,
): Promise<Uint8Array> {
  try {
    return await dependencies.objects.get({ artifact, signal })
  } catch (error) {
    if (error instanceof ContentAssetPipelineExecutionError) throw error
    throw new ContentAssetPipelineExecutionError('CONTENT_ASSET_OBJECT_READ_FAILED', true)
  }
}

function copyStep(locale: ContentAssetRegionalCopyLocale) {
  return locale === 'zh-CN' ? 'REGIONAL_COPY_ZH_CN' as const : 'REGIONAL_COPY_EN_US' as const
}
function specStep(locale: ContentAssetRegionalCopyLocale) {
  return locale === 'zh-CN' ? 'BROCHURE_SPEC_ZH_CN' as const : 'BROCHURE_SPEC_EN_US' as const
}
function htmlStep(locale: ContentAssetRegionalCopyLocale) {
  return locale === 'zh-CN' ? 'HTML_ZH_CN' as const : 'HTML_EN_US' as const
}
function pdfStep(locale: ContentAssetRegionalCopyLocale) {
  return locale === 'zh-CN' ? 'PDF_ZH_CN' as const : 'PDF_EN_US' as const
}
function copyArtifactKey(locale: ContentAssetRegionalCopyLocale) { return `regional-copy:${locale}` }
function specArtifactKey(locale: ContentAssetRegionalCopyLocale) { return `brochure-spec:${locale}` }
function htmlArtifactKey(locale: ContentAssetRegionalCopyLocale) { return `brochure-html:${locale}` }
function pdfArtifactKey(locale: ContentAssetRegionalCopyLocale) { return `brochure-pdf:${locale}` }

function deterministicUuid(value: string): string {
  const hash = sha256Hex(value)
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

function validateInput(input: ContentAssetPipelineInput): void {
  if (input.schemaVersion !== 'content-asset-workflow-runtime-input/1'
    || input.workflowRunId !== input.jobId
    || input.uploads.length < 1 || input.uploads.length > 8
    || !hashPattern.test(input.inputFingerprint)
    || !input.imageGeneration.prompt.trim()
    || input.uploads.some(({ inputArtifact }) =>
      inputArtifact.jobId !== input.jobId || inputArtifact.kind !== 'INPUT_IMAGE')) {
    throw new TypeError('CONTENT_ASSET_PIPELINE_INPUT_INVALID')
  }
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`CONTENT_ASSET_REQUIRED:${name}`)
  return value
}

function hashCanonical(value: unknown): string {
  return sha256Hex(JSON.stringify(canonicalValue(value)))
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return sha256Hex(Buffer.from(value).toString('base64'))
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
