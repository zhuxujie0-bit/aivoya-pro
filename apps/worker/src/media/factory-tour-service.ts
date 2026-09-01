import {
  createFactoryTourExecutor,
  FACTORY_TOUR_DISCLOSURE,
  FACTORY_TOUR_EXECUTION_INPUT_VERSION,
  type FactoryTourEvidencePort,
  type FactoryTourExecutionInput,
  type FactoryTourFamily,
  type FactoryTourReferencePort,
  type FactoryTourResolvedEvidence,
  type ProductAssetContext,
} from '@aivoya/media-engine/factory-tour'
import { generateStoryboards, storyboardLlmFromProvider } from '@aivoya/media-engine'
import type { ScreenwriterCtx, Storyboard } from '@aivoya/media-engine'
import type { LlmProvider, ProviderExecutionContext, TextCompletionCapable } from '@aivoya/provider-sdk'

import { ArkClipMediaProvider } from './ark-clip-media-provider.js'
import { createFactoryTourFrameProvider } from './codex-frame-media-provider.js'
import { FfmpegFactoryTourAssembler } from './ffmpeg-factory-tour-assembler.js'
import { FfmpegMp4Inspector } from './ffmpeg-mp4-inspector.js'

export type FactoryTourRequest = Readonly<{
  tenantId: string
  productId: string
  productVersion: number
  /** The confirmed snapshot the product side already resolved; never assembled from client input. */
  context: ProductAssetContext
  family: FactoryTourFamily
  signal: AbortSignal
}>

export type FactoryTourOutput = Readonly<{
  bytes: Uint8Array
  mimeType: 'video/mp4'
  filename: string
  /**
   * A fact about provenance: this artifact is a synthetic, AI-generated visualization. Content
   * compliance for this line (no fabricated certification numbers, test reports, brand endorsements,
   * sales figures, ratings, or awards) is enforced upstream in the storyboard — `COMPLIANCE_RULE` in
   * the writer prompt and the "合规" judge dimension in `packages/media-engine/src/video/genres.ts` —
   * not by anything in this media-production step. Deleting this field would mean the system no
   * longer knows which past outputs were AI-generated, which is the record legal review needs when it
   * revisits `docs/factory-tour-ai-disclosure-open-question.md`.
   */
  truthLabel: typeof FACTORY_TOUR_DISCLOSURE
  durationMs: number
  width: number
  height: number
  sha256: string
  /** Paid clip submissions with their provider task ids, for reconciling the bill. */
  spend: readonly FactoryTourSpendEvent[]
}>

export type FactoryTourSpendEvent = Readonly<{
  taskId: string
  durationSeconds: number
  resolution: string
}>

export class FactoryTourGenerationError extends Error {
  constructor(
    readonly code: string,
    readonly stage: string,
    readonly retryable: boolean,
    /** Submissions already paid for before the failure; a failed run still costs money. */
    readonly spend: readonly FactoryTourSpendEvent[],
  ) {
    super(`${stage}:${code}`)
    this.name = 'FactoryTourGenerationError'
  }
}

export type FactoryTourServiceDependencies = Readonly<{
  /**
   * Resolves the tenant-bound product snapshot, its Evidence closure and its filmable process steps.
   * Injected rather than built here: reading product data is the product side's boundary, and this
   * service must not grow its own path to the database.
   */
  evidence: FactoryTourEvidencePort
  /** Loads the confirmed reference image bytes named by the snapshot. */
  references: FactoryTourReferencePort
  /** Drives storyboard authoring. Only its text completion is used. */
  llm: LlmProvider & TextCompletionCapable
}>

export type FactoryTourServiceOptions = Readonly<{
  /**
   * Hard ceiling on paid clip submissions per run. Required, with no default: a caller that has not
   * thought about the ceiling is exactly the caller who should not be starting a metered render.
   */
  maxPaidClips: number
  shotCount?: number
  language?: string
  aspectRatio?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4'
  resolution?: '480p' | '720p' | '1080p'
  templateVersion?: string
  executionVersion?: string
  onSpend?: (event: FactoryTourSpendEvent) => void
}>

export interface FactoryTourService {
  generate(request: FactoryTourRequest, idempotencyKey: string): Promise<FactoryTourOutput>
}

/**
 * Assembles the factory-tour line into one callable unit.
 *
 * The split is deliberate. Everything that turns approved facts into pixels — storyboard authoring,
 * first frames, clips, assembly, disclosure burn-in, decoding — is built here from configuration,
 * because it is one mechanism and splitting it across callers is how two of them end up subtly
 * different. Everything that reads product data is injected, because that boundary belongs to the
 * product side and a second path to the same rows is how the two drift.
 *
 * `idempotencyKey` is the caller's: retrying the same job must pass the same key, or already-paid
 * frames and clips cannot be replayed and the retry buys them again.
 */
export function createFactoryTourService(
  dependencies: FactoryTourServiceDependencies,
  options: FactoryTourServiceOptions,
): FactoryTourService {
  if (!Number.isInteger(options.maxPaidClips) || options.maxPaidClips < 1) {
    throw new Error('FACTORY_TOUR_SERVICE_CLIP_CEILING_INVALID')
  }
  const shotCount = options.shotCount ?? 5
  if (!Number.isInteger(shotCount) || shotCount < 3 || shotCount > 12) {
    throw new Error('FACTORY_TOUR_SERVICE_SHOT_COUNT_INVALID')
  }
  const language = options.language ?? 'zh-CN'
  const aspectRatio = options.aspectRatio ?? '16:9'
  const templateVersion = options.templateVersion ?? '1.0.0'
  // Dots and dashes only: the executor's version field rejects '/', and a default that violates it
  // fails every first call with a generic INPUT_INVALID that points nowhere near the real cause.
  const executionVersion = options.executionVersion ?? 'factory-tour-service.1'
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(executionVersion)) {
    throw new Error('FACTORY_TOUR_SERVICE_EXECUTION_VERSION_INVALID')
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(templateVersion)) {
    throw new Error('FACTORY_TOUR_SERVICE_TEMPLATE_VERSION_INVALID')
  }

  return {
    async generate(request, idempotencyKey) {
      const spend: FactoryTourSpendEvent[] = []
      const clipProvider = new ArkClipMediaProvider({
        maxPaidSubmissions: options.maxPaidClips,
        resolution: options.resolution ?? '720p',
        onSpend: (event) => {
          spend.push(event)
          options.onSpend?.(event)
        },
      })

      const executor = createFactoryTourExecutor({
        evidence: dependencies.evidence,
        references: dependencies.references,
        storyboard: {
          create: async (input) => authorStoryboard({
            llm: dependencies.llm,
            tenantId: request.tenantId,
            requestId: input.idempotencyKey,
            resolved: input.resolved,
            shotCount,
            signal: input.signal,
          }),
        },
        frameProvider: createFactoryTourFrameProvider(),
        clipProvider,
        assembler: new FfmpegFactoryTourAssembler(),
        artifactInspector: new FfmpegMp4Inspector(),
      })

      const input: FactoryTourExecutionInput = {
        schemaVersion: FACTORY_TOUR_EXECUTION_INPUT_VERSION,
        executionVersion,
        tenantId: request.tenantId,
        product: { productId: request.productId, productVersion: request.productVersion },
        context: request.context,
        family: request.family,
        language,
        aspectRatio,
        templateVersion,
        idempotencyKey,
      }

      const result = await executor.execute(input, request.signal)
      if (result.status === 'FAILED') {
        // The already-incurred spend travels with the failure. A run that costs money and then
        // reports only a code leaves nobody able to reconcile the bill or ask the provider why.
        throw new FactoryTourGenerationError(
          result.failure.code,
          result.failure.stage,
          result.failure.retryable,
          spend,
        )
      }
      if (result.artifact.kind !== 'INLINE_BYTES') {
        throw new FactoryTourGenerationError('OUTPUT_INVALID', 'VALIDATE_OUTPUT', false, spend)
      }
      return {
        bytes: result.artifact.bytes,
        mimeType: 'video/mp4',
        filename: 'factory-tour.mp4',
        truthLabel: FACTORY_TOUR_DISCLOSURE,
        durationMs: result.artifact.durationMs,
        width: result.artifact.width,
        height: result.artifact.height,
        sha256: result.artifact.sha256,
        spend,
      }
    },
  }
}

/**
 * Turns the resolved facts into a storyboard of exactly the requested length.
 *
 * The model's output is treated as a draft of pacing and camera, never of content: the executor
 * rebuilds every process shot from an Evidence-bound step regardless of what the scene text says.
 * Trimming to `shotCount` here rather than asking the model for that count keeps the plan's length
 * a property of this service instead of a hope about the model's obedience.
 */
async function authorStoryboard(input: Readonly<{
  llm: LlmProvider & TextCompletionCapable
  tenantId: string
  requestId: string
  resolved: FactoryTourResolvedEvidence
  shotCount: number
  signal: AbortSignal
}>): Promise<Storyboard> {
  const brief = [
    `Product: ${input.resolved.productName}.`,
    ...input.resolved.knowledge.map((entry) => entry.body),
    ...input.resolved.processSteps.map(({ segment, station }) => `${segment} includes ${station}.`),
  ].join(' ')

  const context: ProviderExecutionContext = {
    tenantId: input.tenantId,
    requestId: input.requestId,
    signal: input.signal,
  }
  const storyboardContext: ScreenwriterCtx = {
    subject: input.resolved.productName,
    brief,
    durationS: input.shotCount * 4,
    language: '中文',
  }
  const batch = await generateStoryboards({
    llm: storyboardLlmFromProvider(input.llm, context),
    genreId: '工厂巡礼',
    candidates: 2,
    pick: 1,
    ctx: storyboardContext,
  })

  const drafted = batch.top[0]
  if (!drafted) throw new Error('FACTORY_TOUR_STORYBOARD_EMPTY')
  const shots = drafted.shots.slice(0, input.shotCount).map((shot, index) => ({ ...shot, index }))
  if (shots.length !== input.shotCount) throw new Error('FACTORY_TOUR_STORYBOARD_TOO_SHORT')
  return { ...drafted, shots, totalDurationS: input.shotCount * 4 }
}
