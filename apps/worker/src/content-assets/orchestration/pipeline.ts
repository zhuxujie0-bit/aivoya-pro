import { createHash } from 'node:crypto'

import {
  CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION,
  contentAssetRegionalCopyInputSchema,
  contentAssetRegionalCopySchema,
  contentAssetStageOneReviewSchema,
  contentAssetTextGroundedReviewSchema,
  type ContentAssetBrochurePair,
  type ContentAssetBrochureSpec,
  type ContentAssetRegionalCopy,
  type ContentAssetRegionalCopyInput,
  type ContentAssetRegionalCopyLocale,
  type ContentAssetStageOneReview,
  type ContentAssetTextGroundedReview,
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
  ContentAssetPipelineSucceeded,
  ContentAssetProviderIdentity,
  ContentAssetWorkflowExecution,
  PersistedGeneratedImage,
} from './types.js'

const LOCALES = ['zh-CN', 'en-US'] as const
const hashPattern = /^[a-f0-9]{64}$/u

/**
 * The one language every composed poster is written in, regardless of which locale slot it is
 * registered under.
 *
 * A poster carries three pieces of text: title, summary, and the feature bullets. Only the first two
 * are written by the regional-copy model in the requested language — the bullets are the vision
 * stage's own observed feature text, carried through verbatim as HARD claims bound to their evidence
 * blocks (see providers.ts's visibleFeatureClaims and the comment above it explaining why the model
 * is deliberately never allowed to author them). That vision text is English. So a zh-CN poster came
 * out with a Chinese headline above English bullets — mixed-language on a single small canvas, which
 * looks broken rather than bilingual.
 *
 * Until feature text can be localized without letting the model rewrite an evidence-bound claim,
 * the poster picks one language and stays in it. English, because the posters ship to overseas
 * buyers. This does NOT change the brochure PDF, which is genuinely per-locale (its layout has room
 * to present a claim in its original language) — only the poster, which does not.
 */
const POSTER_COPY_LOCALE = 'en-US' satisfies (typeof LOCALES)[number]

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
      if (input.inputMode === 'VISUAL_REFERENCE' && admitted.accepted.length < 1) {
        return failure('EVIDENCE', 'CONTENT_ASSET_ADMISSION_EMPTY', false)
      }

      try {
        const reviewResult = await stageBoundary<ContentAssetStageOneReview | ContentAssetTextGroundedReview>('EVIDENCE', async () =>
          input.inputMode === 'TEXT_GROUNDED'
            ? await runTextEvidenceStage(dependencies, input, execution, signal)
            : await runEvidenceStage(dependencies, input, execution, admitted.accepted, signal))
        if (reviewResult.status === 'FAILED') return { ...reviewResult, failedStage: 'EVIDENCE' }
        const review = reviewResult.value
        if (input.inputMode === 'VISUAL_REFERENCE'
          && (review.productProfile.productName.state !== 'OBSERVED'
            || review.productProfile.category.state !== 'OBSERVED')) {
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
        // Angle images are optional companions of the hero image (a skipped angle is not a
        // failure); the fixed key set makes this a deterministic lookup on both fresh and
        // replayed runs.
        const angleImageArtifacts: ContentAssetWorkflowArtifact[] = []
        for (const { key } of input.inputMode === 'VISUAL_REFERENCE' ? GENERATED_ANGLE_SPECS : []) {
          const found = await findArtifact(dependencies, execution, generatedAngleArtifactKey(key))
          if (found) angleImageArtifacts.push(found)
        }

        const copies = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetRegionalCopy>
        for (const locale of LOCALES) {
          const step = copyStep(locale)
          const result = await stageBoundary(step, async () => await runCopyStage(
            dependencies, input, execution, locale, review, signal,
          ))
          if (result.status === 'FAILED') return { ...result, failedStage: step }
          copies[locale] = result.value
        }

        // Every accepted upload beyond the one used as the cover's fallback — real customer photos
        // the PRODUCT_OVERVIEW page can honestly show. composeContentAssetBrochureSpec caps how
        // many actually get a slot and reports the rest via pageCoverage.
        const additionalImageArtifacts = admitted.accepted.slice(1).map(({ artifact }) => artifact)
        let pair: ContentAssetBrochurePair
        try {
          pair = composeContentAssetBrochurePair({
            copies: [copies['zh-CN'], copies['en-US']],
            inputMode: input.inputMode,
            generatedImage,
            ...(admitted.accepted[0] ? { uploadedFallback: admitted.accepted[0].artifact } : {}),
            additionalImages: additionalImageArtifacts,
            angleImages: angleImageArtifacts,
          })
        } catch {
          return failure('BROCHURE_SPEC_ZH_CN', 'CONTENT_ASSET_BROCHURE_FACT_DRIFT', false)
        }

        const specs = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetWorkflowArtifact>
        for (const locale of LOCALES) {
          const spec = required(pair.specs.find((candidate) => candidate.locale === locale), `${locale} spec`)
          const result = await stageBoundary(specStep(locale), async () => await runSpecStage(
            dependencies, input, execution, locale, spec, copies[locale], generatedImage,
            additionalImageArtifacts, angleImageArtifacts, signal,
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
        // Every UPLOADED-only image slot (PRODUCT_OVERVIEW's gallery — see brochure-spec.ts) needs
        // its own data URI loaded here, up front and once, exactly like the single generated image
        // above: renderContentAssetBrochureHtml is synchronous and cannot fetch bytes lazily, and
        // both locale specs reference the same underlying photos, so loading them twice (once per
        // locale, inside runHtmlStage) would be wasted I/O. Slots that also carry a GENERATED
        // candidate (COVER's fallback) are deliberately left alone: the generated image is always
        // present in imageDataUris, so that fallback candidate is never actually selected today,
        // and eagerly resolving it would turn a customer's unreadable raw upload into a fatal error
        // for a photo the brochure was never going to show.
        const imageDataUris = new Map<string, string>([[generatedImage.artifactId, generatedBytes]])
        for (const angleArtifact of angleImageArtifacts) {
          try {
            imageDataUris.set(angleArtifact.artifactId, await controlledImageDataUri(dependencies, angleArtifact, signal))
          } catch (error) {
            return failure(
              'HTML_ZH_CN',
              safeError(error, 'CONTENT_ASSET_IMAGE_LOAD_FAILED'),
              error instanceof ContentAssetPipelineExecutionError ? error.retryable : false,
            )
          }
        }

        // Poster synthesis: the same GENERATED_IMAGE + REGIONAL_COPY this run already produced,
        // composited into a single-page poster PNG. Deliberately not gated on the
        // request's generationType (the pipeline never sees it — see ContentAssetPipelineInput) and
        // not persisted as a ContentAssetWorkflowArtifact/checkpoint (that would need a new artifact
        // kind + a 7-slot manifest change): it is cheap, local, paid-provider-free recomputation, so
        // redoing it on every attempt (including replay) is fine. JobRunner.materializeContentAsset
        // is the only place that decides whether a given job actually surfaces this output. Reuses
        // generatedBytes (decoded back from its data-URI form) instead of a second object-store read
        // of the same GENERATED_IMAGE artifact — same bytes controlledImageDataUri already fetched
        // above.
        // Composed and stored ONCE, then referenced from both locale slots — not once per locale.
        // Both the copy and the compositor's own locale-dependent typesetting (font choice, line
        // breaking) follow POSTER_COPY_LOCALE rather than the slot's locale (see its comment), so
        // the per-locale loop this replaces fed the compositor byte-for-byte identical inputs twice
        // and uploaded two identical PNGs. Measured on real completed runs before this change: both
        // slots came back with the same sha256 and the same byteSize (e.g. job a747d0bf, both slots
        // c3fb57fb…/1276722 bytes). The result contract still requires exactly one slot per locale
        // (contentAssetWorkflowJobResultSchema) and JobRunner still looks the poster up by the
        // request's locale, so both slots remain and neither locale request 404s — they simply share
        // the one stored object now. Per-locale `filename` is kept as-is so a download's name does
        // not change; only the duplicate compose + upload is gone. The artifact key drops its locale
        // suffix because there is no longer anything locale-specific about the object.
        const generatedImageRawBytes = dataUriToBytes(generatedBytes)
        let composedPoster: Uint8Array
        try {
          composedPoster = await dependencies.posterComposer.compose({
            locale: POSTER_COPY_LOCALE,
            productImage: { bytes: generatedImageRawBytes, mimeType: 'image/png' },
            copy: copies[POSTER_COPY_LOCALE],
            signal,
          })
        } catch (error) {
          return failure(
            'HTML_ZH_CN',
            safeError(error, 'CONTENT_ASSET_POSTER_COMPOSE_FAILED'),
            error instanceof ContentAssetPipelineExecutionError ? error.retryable : true,
          )
        }
        let storedPoster
        try {
          storedPoster = await dependencies.objects.put({
            execution, artifactKey: 'poster-image', content: composedPoster, mimeType: 'image/png',
          })
        } catch {
          return failure('HTML_ZH_CN', 'CONTENT_ASSET_OBJECT_STORE_FAILED', true)
        }
        const posterArtifacts: ContentAssetPipelineSucceeded['posterArtifacts'][number][] = LOCALES.map((locale) => ({
          locale,
          objectKey: storedPoster.objectKey,
          sha256: storedPoster.sha256,
          byteSize: storedPoster.byteSize.toString(),
          mimeType: 'image/png',
          filename: `poster-${locale}.png`,
        }))

        const additionalImageById = new Map(additionalImageArtifacts.map((artifact) => [artifact.artifactId, artifact]))
        const uploadOnlyAssetIds = new Set(
          pair.specs.flatMap((spec) => spec.pages.flatMap((page) => page.imageSlots))
            .filter((slot) => !slot.candidates.some((candidate) => candidate.role === 'GENERATED'))
            .flatMap((slot) => slot.candidates.map((candidate) => candidate.assetId)),
        )
        for (const assetId of uploadOnlyAssetIds) {
          if (imageDataUris.has(assetId)) continue
          const artifact = additionalImageById.get(assetId)
          if (!artifact) return failure('HTML_ZH_CN', 'CONTENT_ASSET_BROCHURE_UPLOADED_IMAGE_MISSING', false)
          try {
            imageDataUris.set(assetId, await controlledImageDataUri(dependencies, artifact, signal))
          } catch (error) {
            return failure(
              'HTML_ZH_CN',
              safeError(error, 'CONTENT_ASSET_IMAGE_LOAD_FAILED'),
              error instanceof ContentAssetPipelineExecutionError ? error.retryable : false,
            )
          }
        }
        const htmlArtifacts = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetWorkflowArtifact>
        for (const locale of LOCALES) {
          const result = await stageBoundary(htmlStep(locale), async () => await runHtmlStage(
            dependencies, input, execution, locale, pair, specs[locale], generatedImage,
            imageDataUris, additionalImageArtifacts, angleImageArtifacts, signal,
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
        return { status: 'SUCCEEDED', manifest: manifestResult.value, posterArtifacts }
      } catch {
        return failure('EVIDENCE', 'CONTENT_ASSET_PIPELINE_UNEXPECTED', false)
      }
    },
  }
}

async function runTextEvidenceStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  signal: AbortSignal,
) {
  const review = contentAssetTextGroundedReviewSchema.parse(input.textGrounding)
  const result = await runDeterministicArtifactStage(dependencies, execution, {
    step: 'EVIDENCE',
    inputFingerprint: review.semanticOutputFingerprint,
    artifactKey: 'evidence-bundle',
    signal,
    retryableOnFailure: true,
    produce: async () => {
      const evidence = await writeJsonArtifact(dependencies, execution, {
        artifactKey: 'evidence-bundle',
        kind: 'EVIDENCE_BUNDLE',
        locale: null,
        checkpointStep: 'EVIDENCE',
        schemaVersion: review.schemaVersion,
        contentFingerprint: hashCanonical(review.evidenceBundle),
        filename: 'text-grounded-evidence-bundle.json',
        value: review,
        provenance: emptyProvenance(),
        sources: [],
      })
      await writeJsonArtifact(dependencies, execution, {
        artifactKey: 'product-profile',
        kind: 'PRODUCT_PROFILE',
        locale: null,
        checkpointStep: 'EVIDENCE',
        schemaVersion: review.productProfile.schemaVersion,
        contentFingerprint: hashCanonical({ productProfile: review.productProfile, readiness: review.readiness }),
        filename: 'text-grounded-product-profile.json',
        value: { productProfile: review.productProfile, readiness: review.readiness },
        provenance: emptyProvenance(),
        sources: [sourceLink(evidence, 'EVIDENCE')],
      })
      return evidence
    },
  })
  return result.status === 'FAILED' ? result : { status: 'SUCCEEDED' as const, value: review }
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
  // 指纹只能由"这次付费请求在语义上是什么"构成，不能掺 per-run 的存储别名。
  // 这里原本还有 `artifactId: artifact.artifactId`——那是本次 run 为同一个上传重新登记的
  // INPUT_IMAGE 行 id（artifact 表按 workflow_run_id 隔离，同一张图每跑一次就换一个 id）。
  // 它对"请求内容是否相同"零贡献，却让两次语义完全相同的请求永远算出不同的 requestKeyHash，
  // 于是 cawc_provider_request_key 这道跨 run 唯一索引永远撞不上，
  // runPaidProviderStage 里那整套跨任务复用（见 paid-provider-stage.ts 的 reuseProviderRequest）
  // 从来没有被触发过——用户先生成海报再生成手册，同一批图会被原样重新付费识别一遍。
  // sourceId（= file_uploads.id）与 sha256 才是跨 run 稳定的内容标识，留它们就够了。
  const stageInputFingerprint = hashCanonical({
    sources: uploads.map(({ source }) => ({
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
    loadReusableOutput: async (source) => {
      const found = await findReusableArtifact(dependencies, execution, source.jobId, 'evidence-bundle')
      return found && contentAssetStageOneReviewSchema.parse(await readJson(dependencies, found, signal))
    },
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

// Fixed viewing-angle library for the extra generated images (ported from the old
// brochure-slots.mts practice: one deterministic prompt per slot, anchored to the reference
// images, with the same text-discipline hard constraint as the hero prompt). The product's
// observed name/category are injected as grounding so a sparse single-photo upload still
// yields angle images that stay on-subject instead of drifting.
const GENERATED_ANGLE_SPECS: readonly Readonly<{ key: string, prompt: string }>[] = [
  {
    key: 'side-profile',
    prompt: 'Side-profile studio photograph of the same product as the reference images, '
      + 'three-quarter rear angle showing the body silhouette and ports, clean neutral background, '
      + 'soft even lighting, realistic materials and proportions.',
  },
  {
    key: 'detail-macro',
    prompt: 'Macro close-up of the most distinctive functional detail of the same product as the '
      + 'reference images (connector, control, surface texture), shallow depth of field, '
      + 'clean neutral background, realistic materials.',
  },
  {
    key: 'context-scene',
    prompt: 'The same product as the reference images photographed in a realistic usage scene on a '
      + 'desk or workbench, softly lit environment, product remains the clear subject.',
  },
]
const ANGLE_TEXT_DISCIPLINE = ' No added text, no logos, no invented branding, no people.'

function generatedAngleRequests(review: ContentAssetStageOneReview): readonly Readonly<{ key: string, prompt: string }>[] {
  // The pipeline gates on both fields being OBSERVED before IMAGE_GENERATION runs; the narrowing
  // here is for the type system, with a neutral fallback that never invents specifics.
  const name = review.productProfile.productName
  const category = review.productProfile.category
  const grounding = name.state === 'OBSERVED' && category.state === 'OBSERVED'
    ? `The product is: ${name.value} (${category.value}). `
    : 'The product is the one shown in the reference images. '
  return GENERATED_ANGLE_SPECS.map(({ key, prompt }) => ({ key, prompt: grounding + prompt + ANGLE_TEXT_DISCIPLINE }))
}

export function generatedAngleArtifactKey(angleKey: string): string {
  return `generated-image:${angleKey}`
}

async function runImageStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  uploads: readonly AdmittedContentAssetUpload[],
  review: ContentAssetStageOneReview | ContentAssetTextGroundedReview,
  signal: AbortSignal,
) {
  if (input.imageGeneration.providerProfileVersion !== dependencies.imageGeneration.identity.profileVersion) {
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_IMAGE_PROFILE_MISMATCH', retryable: false }
  }
  const selected = uploads
  const references = await Promise.all(selected.map(async ({ source, artifact }) => ({
    artifactId: artifact.artifactId,
    mimeType: source.mimeType,
    sha256: source.sha256,
    bytes: await readObject(dependencies, artifact, signal),
  })))
  const angles = input.inputMode === 'VISUAL_REFERENCE'
    ? generatedAngleRequests(review as ContentAssetStageOneReview)
    : []
  const request = {
    inputMode: input.inputMode,
    sourceProfileFingerprint: review.semanticOutputFingerprint,
    prompt: input.imageGeneration.prompt,
    promptProfileVersion: input.imageGeneration.promptProfileVersion,
    references,
    angles,
  }
  const imageIdentity = {
    ...dependencies.imageGeneration.identity,
    promptFingerprint: sha256Hex(input.imageGeneration.prompt),
  }
  // 同 runEvidenceStage 的说明：references 里原本也带 `artifactId`，那是 per-run 的存储别名，
  // 会让跨任务复用永远撞不上。mimeType + sha256 已经唯一确定了送进模型的参考图内容。
  const stageInputFingerprint = hashCanonical({
    inputMode: input.inputMode,
    sourceProfileFingerprint: review.semanticOutputFingerprint,
    promptFingerprint: sha256Hex(input.imageGeneration.prompt),
    promptProfileVersion: input.imageGeneration.promptProfileVersion,
    references: references.map(({ mimeType, sha256 }) => ({ mimeType, sha256 })),
    angles,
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
    loadReusableOutput: async (source) => {
      const found = await findReusableArtifact(dependencies, execution, source.jobId, 'generated-image')
      if (!found || found.mimeType !== 'image/png') return undefined
      // 角度图必须跟主图一起取回。persistOutput 下面会把 extraImages 逐张落成
      // generated-image:<angleKey>，所以这里少返回一张，复用出来的那次生成就会比原生成
      // 少掉对应的角度图，手册的 PRODUCT_OVERVIEW 页跟着少图——两次生成的产物不再等价。
      // 这个坑此前一直存在但从未暴露，因为复用路径根本没被触发过（见上面 stageInputFingerprint
      // 的说明）。角度键是 GENERATED_ANGLE_SPECS 里的固定枚举，所以这是确定性查找；
      // 与原始路径一致，缺某个角度不算失败（单张角度图失败时本来就是跳过的）。
      const extraImages: { angleKey: string, bytes: Uint8Array, mimeType: 'image/png' }[] = []
      for (const { key } of input.inputMode === 'VISUAL_REFERENCE' ? GENERATED_ANGLE_SPECS : []) {
        const angle = await findReusableArtifact(
          dependencies, execution, source.jobId, generatedAngleArtifactKey(key),
        )
        if (!angle || angle.mimeType !== 'image/png') continue
        extraImages.push({
          angleKey: key,
          bytes: await readObject(dependencies, angle, signal),
          mimeType: 'image/png',
        })
      }
      return { bytes: await readObject(dependencies, found, signal), mimeType: 'image/png' as const, extraImages }
    },
    persistOutput: async (image: PersistedGeneratedImage) => {
      const profile = required(
        await findArtifact(dependencies, execution, 'product-profile'),
        'product profile',
      )
      const generatedSources = input.inputMode === 'TEXT_GROUNDED'
        ? [sourceLink(profile, 'EVIDENCE')]
        : [...selected.map(({ artifact }) => sourceLink(artifact, 'INPUT')), sourceLink(profile, 'EVIDENCE')]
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
        sources: generatedSources,
      })
      for (const extra of image.extraImages ?? []) {
        await writeBinaryArtifact(dependencies, execution, {
          artifactKey: generatedAngleArtifactKey(extra.angleKey),
          kind: 'GENERATED_IMAGE',
          locale: null,
          checkpointStep: 'IMAGE_GENERATION',
          schemaVersion: 'content-asset-generated-image/1',
          filename: `generated-image-${extra.angleKey}.png`,
          mimeType: extra.mimeType,
          content: extra.bytes,
          provenance: provenanceFrom(imageIdentity),
          sources: generatedSources,
        })
      }
      return { value: artifact, outputFingerprint: artifact.contentFingerprint }
    },
  })
}

async function runCopyStage(
  dependencies: ContentAssetPipelineDependencies,
  input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  locale: ContentAssetRegionalCopyLocale,
  review: ContentAssetStageOneReview | ContentAssetTextGroundedReview,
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
    loadReusableOutput: async (source) => {
      const found = await findReusableArtifact(dependencies, execution, source.jobId, copyArtifactKey(locale))
      return found && contentAssetRegionalCopySchema.parse(await readJson(dependencies, found, signal))
    },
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
  _copy: ContentAssetRegionalCopy,
  image: ContentAssetWorkflowArtifact,
  additionalImages: readonly ContentAssetWorkflowArtifact[],
  angleImages: readonly ContentAssetWorkflowArtifact[],
  signal: AbortSignal,
) {
  return await runDeterministicArtifactStage(dependencies, execution, {
    step: specStep(locale),
    inputFingerprint: hashCanonical({ spec, templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION }),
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
        // additionalImages beyond what the spec actually placed on PRODUCT_OVERVIEW are not cited
        // here — they were observed (see pageCoverage) but never became part of this document.
        sources: [
          sourceLink(copyArtifact, 'DERIVED_FROM'),
          sourceLink(image, 'DERIVED_FROM'),
          ...[...additionalImages, ...angleImages]
            .filter((artifact) => spec.pages.some((page) =>
              page.imageSlots.some((slot) => slot.candidates.some((candidate) => candidate.assetId === artifact.artifactId))))
            .map((artifact) => sourceLink(artifact, 'DERIVED_FROM')),
        ],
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
  imageDataUris: ReadonlyMap<string, string>,
  additionalImages: readonly ContentAssetWorkflowArtifact[],
  angleImages: readonly ContentAssetWorkflowArtifact[],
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
      // 纯文字资料模式下封面图是按知识生成的概念视觉。声明必须印在交付物上——
      // 客户手里只有这份手册，看不到生成对话框里的那句说明。
      const rendered = renderContentAssetBrochureHtml(spec, imageDataUris, {
        conceptualVisuals: input.inputMode === 'TEXT_GROUNDED',
      })
      // Only slots that actually carry a GENERATED candidate are held to "the generated image must
      // win, never the upload" — PRODUCT_OVERVIEW's gallery slots are UPLOADED-only by design (see
      // brochure-spec.ts) and are not a fallback at all, so they must not trip this check.
      const generatedCandidateSlotIds = new Set(
        spec.pages.flatMap((page) => page.imageSlots)
          .filter((slot) => slot.candidates.some((candidate) => candidate.role === 'GENERATED'))
          .map((slot) => slot.slotId),
      )
      const generatedAssetIds = new Set([image.artifactId, ...angleImages.map(({ artifactId }) => artifactId)])
      if (rendered.imageDecisions.some(({ slotId, selectedRole, assetId, fallbackUsed }) =>
        generatedCandidateSlotIds.has(slotId)
        && (selectedRole !== 'GENERATED' || !generatedAssetIds.has(assetId) || fallbackUsed))) {
        throw new Error('CONTENT_ASSET_GENERATED_IMAGE_CLOSURE_FAILED')
      }
      const usedAdditionalImages = [...additionalImages, ...angleImages].filter((artifact) =>
        rendered.imageDecisions.some((decision) => decision.assetId === artifact.artifactId))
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
        sources: [
          sourceLink(specArtifact, 'RENDERED_FROM'),
          sourceLink(image, 'RENDERED_FROM'),
          ...usedAdditionalImages.map((artifact) => sourceLink(artifact, 'RENDERED_FROM')),
        ],
      })
    },
  })
}

async function runPdfStage(
  dependencies: ContentAssetPipelineDependencies,
  _input: ContentAssetPipelineInput,
  execution: ContentAssetWorkflowExecution,
  locale: ContentAssetRegionalCopyLocale,
  htmlArtifact: ContentAssetWorkflowArtifact,
  signal: AbortSignal,
) {
  return await runDeterministicArtifactStage(dependencies, execution, {
    step: pdfStep(locale),
    inputFingerprint: hashCanonical({ html: htmlArtifact.contentFingerprint, template: CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION }),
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
      } catch (writeError) {
        console.error('[content-asset-workflow] checkpoint write failed:', describeCause(writeError))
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
  } catch (writeError) {
    console.error('[content-asset-workflow] checkpoint write failed:', describeCause(writeError))
    return { status: 'FAILED' as const, errorCode: 'CONTENT_ASSET_CHECKPOINT_WRITE_FAILED', retryable: true }
  }
  return { status: 'SUCCEEDED' as const, value: artifact }
}

/**
 * Formats a checkpoint-write failure cause for the worker log without leaking secrets or full row
 * contents — just the error's name/message, so the next person can diagnose a persistence failure
 * from the worker log instead of needing a database server log. Mirrors paid-provider-stage.ts's
 * helper of the same name; deterministic-step failures here can never be the provider-request-key
 * collision that file classifies specially (this stage always starts checkpoints with provider: null),
 * so there is no shared classification to factor out — only this formatting.
 */
function describeCause(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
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

/**
 * Looks up an artifact under a *different* workflow run — the one a paid stage is reusing the
 * verified provider output of (see runPaidProviderStage's reuse-in-progress handling). Only
 * tenantId/jobId are meaningful for an artifact read, so jobGeneration/attemptNumber are unused
 * placeholders here, never this run's own.
 */
async function findReusableArtifact(
  dependencies: ContentAssetPipelineDependencies,
  execution: ContentAssetWorkflowExecution,
  sourceJobId: string,
  artifactKey: string,
): Promise<ContentAssetWorkflowArtifact | undefined> {
  return await findArtifact(
    dependencies,
    { tenantId: execution.tenantId, jobId: sourceJobId, jobGeneration: 0, attemptNumber: 1 },
    artifactKey,
  )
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

/** Inverse of controlledImageDataUri's encoding — decodes a `data:<mime>;base64,<payload>` string
 * back to raw bytes, so a caller that already paid for one read of an artifact (via
 * controlledImageDataUri) never has to read the same object a second time just to get raw bytes. */
function dataUriToBytes(dataUri: string): Uint8Array {
  return Uint8Array.from(Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64'))
}

function regionalCopyInput(
  input: ContentAssetPipelineInput,
  review: ContentAssetStageOneReview | ContentAssetTextGroundedReview,
  locale: ContentAssetRegionalCopyLocale,
): ContentAssetRegionalCopyInput {
  return contentAssetRegionalCopyInputSchema.parse({
    schemaVersion: 'content-asset-regional-copy-input/1',
    inputMode: input.inputMode,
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

function observedFacts(review: ContentAssetStageOneReview | ContentAssetTextGroundedReview) {
  const facts: Array<{ factId: string; value: string; evidenceBlockIds: string[] }> = []
  if (review.productProfile.productName.state === 'OBSERVED') {
    facts.push({ factId: 'product-name', value: review.productProfile.productName.value,
      evidenceBlockIds: [...review.productProfile.productName.evidenceBlockIds] })
  }
  if (review.productProfile.category.state === 'OBSERVED') {
    facts.push({ factId: 'product-category', value: review.productProfile.category.value,
      evidenceBlockIds: [...review.productProfile.category.evidenceBlockIds] })
  }
  const factsFromProfile = review.productProfile.schemaVersion === 'content-asset-text-product-profile/1'
    ? review.productProfile.groundedFacts
    : review.productProfile.visibleFeatures
  for (const feature of factsFromProfile) {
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
  return { ...emptyProvenance(), templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION }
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
  if (input.schemaVersion !== 'content-asset-workflow-runtime-input/2'
    || (input.inputMode !== 'VISUAL_REFERENCE' && input.inputMode !== 'TEXT_GROUNDED')
    || input.workflowRunId !== input.jobId
    || (input.inputMode === 'VISUAL_REFERENCE' && input.uploads.length < 1)
    || (input.inputMode === 'TEXT_GROUNDED' && (input.uploads.length !== 0 || !input.textGrounding))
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
