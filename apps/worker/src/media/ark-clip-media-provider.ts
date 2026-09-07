import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  clampArkDuration,
  clampArkResolution,
  getArkTask,
  isArkEnabled,
  arkModelId,
  submitArkTask,
} from '@aivoya/media-engine'
import {
  MediaProviderError,
  type GeneratedMediaObject,
  type MediaProvider,
  type MediaProviderRequest,
} from '@aivoya/media-engine/media-provider'

export type ArkClipProviderOptions = Readonly<{
  /**
   * Hard ceiling on paid submissions for the lifetime of this instance. Exceeding it fails closed
   * rather than continuing, because the failure mode of a retry loop against a metered video model
   * is a bill nobody authorised, discovered after the fact.
   */
  maxPaidSubmissions: number
  /** '480p' during verification; raise only when the shot content itself is being judged. */
  resolution?: '480p' | '720p' | '1080p'
  cacheDirectory?: string
  pollIntervalMs?: number
  maxPollMs?: number
  onSpend?: (event: Readonly<{ taskId: string; durationSeconds: number; resolution: string }>) => void
}>

/**
 * Generates one factory-tour clip per request through Volcano Ark, driving the first frame supplied
 * by the executor. Ark is metered, so this adapter is built around not paying twice for the same
 * shot: a completed clip is cached under its idempotency key and replayed on retry, and submissions
 * are capped for the instance.
 */
export class ArkClipMediaProvider implements MediaProvider {
  readonly providerKey = 'volcano-ark'
  readonly model = arkModelId()
  readonly maxReferenceImages = 1

  private paidSubmissions = 0

  constructor(private readonly options: ArkClipProviderOptions) {
    if (!Number.isInteger(options.maxPaidSubmissions) || options.maxPaidSubmissions < 1) {
      throw new Error('ARK_CLIP_PROVIDER_CAP_INVALID')
    }
  }

  /** Paid submissions actually made, for reporting real spend instead of estimating it. */
  get submissionCount(): number {
    return this.paidSubmissions
  }

  async generate(input: MediaProviderRequest): Promise<readonly GeneratedMediaObject[]> {
    input.signal.throwIfAborted()
    if (input.request.kind !== 'VIDEO') {
      throw new MediaProviderError('MEDIA_PROVIDER_INPUT_REJECTED', false)
    }
    if (!isArkEnabled()) {
      // Missing key or disabled switch is a configuration fact, not a transient fault; retrying it
      // just burns the job's attempts against a door that is closed on purpose.
      throw new MediaProviderError('MEDIA_PROVIDER_AUTHENTICATION_FAILED', false)
    }
    const frame = input.references[0]
    if (!frame || input.references.length !== 1) {
      throw new MediaProviderError('MEDIA_PROVIDER_INPUT_REJECTED', false)
    }

    const cacheDirectory = this.options.cacheDirectory ?? join(tmpdir(), 'aivoya-ark-clips')
    await mkdir(cacheDirectory, { recursive: true })
    const cachePath = join(cacheDirectory, `${createHash('sha256').update(input.idempotencyKey).digest('hex')}.mp4`)
    const duration = clampArkDuration(input.request.durationSeconds)
    const resolution = clampArkResolution(this.options.resolution ?? '480p')

    if (existsSync(cachePath)) {
      return [await describeClip(await readFile(cachePath), duration, resolution)]
    }
    if (this.paidSubmissions >= this.options.maxPaidSubmissions) {
      throw new MediaProviderError('MEDIA_PROVIDER_THROTTLED', false)
    }

    let taskId: string
    try {
      this.paidSubmissions += 1
      taskId = await submitArkTask({
        // Carried over from Aivo's own video routes, which append this to every prompt. Factory-tour
        // clips are assembled without subtitles or burned-in captions, so the provider is asked not
        // to invent competing on-screen text of its own.
        prompt: `${input.promptSpec.prompt}\nNo subtitles. No burned-in captions.`,
        images: [`data:${frame.mimeType};base64,${Buffer.from(frame.bytes).toString('base64')}`],
        ratio: input.request.aspectRatio,
        duration,
        resolution,
        // Factory-tour clips are stitched into one silent cut; generated audio would be paid for
        // and then discarded by the assembler.
        generateAudio: false,
      })
    } catch (error) {
      throw classify(error)
    }
    this.options.onSpend?.({ taskId, durationSeconds: duration, resolution })

    const bytes = await this.awaitClip(taskId, input.signal)
    const staging = `${cachePath}.partial`
    await writeFile(staging, bytes)
    await rename(staging, cachePath)
    return [await describeClip(bytes, duration, resolution)]
  }

  private async awaitClip(taskId: string, signal: AbortSignal): Promise<Uint8Array> {
    const interval = this.options.pollIntervalMs ?? 5_000
    const deadline = Date.now() + (this.options.maxPollMs ?? 900_000)
    for (;;) {
      signal.throwIfAborted()
      if (Date.now() > deadline) throw new MediaProviderError('MEDIA_PROVIDER_TIMEOUT', true)
      let task: Awaited<ReturnType<typeof getArkTask>>
      try {
        task = await getArkTask(taskId)
      } catch (error) {
        throw classify(error)
      }
      if (task.status === 'FAILED') throw new MediaProviderError('MEDIA_PROVIDER_UNAVAILABLE', false)
      if (task.status === 'COMPLETED') {
        if (!task.videoUrl) throw new MediaProviderError('MEDIA_PROVIDER_INVALID_RESPONSE', false)
        const response = await fetch(task.videoUrl, { signal })
        if (!response.ok) throw new MediaProviderError('MEDIA_PROVIDER_INVALID_RESPONSE', true)
        return new Uint8Array(await response.arrayBuffer())
      }
      await sleep(interval, signal)
    }
  }
}

async function describeClip(
  bytes: Uint8Array,
  durationSeconds: number,
  resolution: string,
): Promise<GeneratedMediaObject> {
  const { width, height } = resolutionPixels(resolution)
  // Ark clip dimensions are nominal: they describe the requested resolution, not an ffmpeg probe
  // of these bytes. The factory-tour executor's final MP4 inspector is the source of truth.
  return { bytes, mimeType: 'video/mp4', width, height, durationMs: durationSeconds * 1_000 }
}

function resolutionPixels(resolution: string): { width: number; height: number } {
  if (resolution === '1080p') return { width: 1920, height: 1080 }
  if (resolution === '720p') return { width: 1280, height: 720 }
  return { width: 854, height: 480 }
}

/**
 * Ark reports faults as prose in an Error message. Only the shape is preserved here — the message
 * itself is dropped, because it can echo request content back and this value crosses into a job
 * record the product side reads.
 */
function classify(error: unknown): MediaProviderError {
  const message = error instanceof Error ? error.message : ''
  if (/not configured/iu.test(message)) return new MediaProviderError('MEDIA_PROVIDER_AUTHENTICATION_FAILED', false)
  if (/\(401\)|\(403\)/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_AUTHENTICATION_FAILED', false)
  if (/\(429\)/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_THROTTLED', true)
  if (/timed out/iu.test(message)) return new MediaProviderError('MEDIA_PROVIDER_TIMEOUT', true)
  if (/\(4\d\d\)/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_INPUT_REJECTED', false)
  return new MediaProviderError('MEDIA_PROVIDER_UNAVAILABLE', true)
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, ms)
    const abort = () => { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
  })
}
