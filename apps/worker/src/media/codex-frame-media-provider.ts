import { mkdir, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

import {
  createCodexCliImageGenerator,
  createOpenAiImageGenerator,
  OPENAI_IMAGE_MAX_REFERENCE_IMAGES,
  type ImageGenerator,
} from '@aivoya/media-engine'
import { openAiOutboundFetch } from '../content-assets/runtime/providers.js'
import {
  MediaProviderError,
  type GeneratedMediaObject,
  type MediaProvider,
  type MediaProviderRequest,
} from '@aivoya/media-engine/media-provider'

export type FactoryTourFrameProvider = 'openai' | 'codex-cli'
export type CodexCliSandbox = 'read-only' | 'workspace-write' | 'danger-full-access'

export type CodexFrameProviderOptions = Readonly<{
  generator?: ImageGenerator
  cacheDirectory?: string
  timeoutMs?: number
  /** Codex CLI sandbox; danger-full-access is never selected implicitly. */
  sandbox?: CodexCliSandbox
}>

/**
 * Resolve the factory-tour frame backend at construction time. OpenAI is the production default;
 * Codex CLI is deliberately reachable only through the exact explicit opt-in value.
 */
export function resolveFactoryTourFrameProvider(
  configured = process.env.FACTORY_TOUR_FRAME_PROVIDER,
): FactoryTourFrameProvider {
  const value = configured?.trim()
  if (!value || value === 'openai') return 'openai'
  if (value === 'codex-cli') return 'codex-cli'
  throw new Error('FACTORY_TOUR_FRAME_PROVIDER_INVALID: use openai or codex-cli')
}

function resolveCodexSandbox(configured = process.env.FACTORY_TOUR_CODEX_SANDBOX): CodexCliSandbox | undefined {
  const value = configured?.trim()
  if (!value) return undefined
  if (value === 'read-only' || value === 'workspace-write' || value === 'danger-full-access') return value
  throw new Error('FACTORY_TOUR_CODEX_SANDBOX_INVALID: use read-only, workspace-write, or danger-full-access')
}

/**
 * Produces factory-tour first frames through the selected image generator.
 *
 * OpenAI Images is the production default. Codex CLI is retained only as an explicit test-period
 * opt-in, so a local subscription tool cannot accidentally become the production backend.
 *
 * The generator writes to a path and this adapter returns bytes, so the file is read back and the
 * temporary copy removed. Frames are cached by idempotency key so a Worker retry redraws nothing.
 */
export class CodexFrameMediaProvider implements MediaProvider {
  readonly providerKey: string
  readonly model: string
  readonly maxReferenceImages = OPENAI_IMAGE_MAX_REFERENCE_IMAGES

  private readonly generator: ImageGenerator
  private readonly provider: FactoryTourFrameProvider

  constructor(private readonly options: CodexFrameProviderOptions = {}) {
    this.provider = resolveFactoryTourFrameProvider()
    this.providerKey = this.provider === 'codex-cli' ? 'codex-cli-image' : 'openai-images'
    this.model = this.provider === 'codex-cli'
      ? 'codex-builtin-image'
      : process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1'
    if (options.generator) {
      this.generator = options.generator
    } else if (this.provider === 'codex-cli') {
      const sandbox = options.sandbox ?? resolveCodexSandbox()
      this.generator = createCodexCliImageGenerator({
        timeoutMs: options.timeoutMs ?? 600_000,
        ...(sandbox ? { sandbox } : {}),
      })
    } else {
      // 出网代理：与内容资产那条路共用同一个已解析环境的 fetch。
      // 没配代理时它就是全局 fetch，行为不变。
      this.generator = createOpenAiImageGenerator({
        timeoutMs: options.timeoutMs ?? 90_000,
        fetchImpl: openAiOutboundFetch,
      })
    }
  }

  async generate(input: MediaProviderRequest): Promise<readonly GeneratedMediaObject[]> {
    input.signal.throwIfAborted()
    if (input.request.kind !== 'IMAGE') {
      throw new MediaProviderError('MEDIA_PROVIDER_INPUT_REJECTED', false)
    }

    const cacheDirectory = this.options.cacheDirectory ?? join(tmpdir(), 'aivoya-codex-frames')
    await mkdir(cacheDirectory, { recursive: true })
    const digest = createHash('sha256').update(input.idempotencyKey).digest('hex')
    const framePath = join(cacheDirectory, `${digest}.png`)

    if (!existsSync(framePath)) {
      const references = await this.materializeReferences(input, cacheDirectory, digest)
      try {
        await this.generator.generate({
          // Verbatim: the prompt is the output of the layered framework and the executor has already
          // bound it to Evidence. Any rewriting here would silently detach the frame from the facts
          // it is supposed to depict.
          prompt: input.promptSpec.prompt,
          outputPath: framePath,
          ...(references.length > 0 ? { referenceImagePaths: references } : {}),
          // A portrait or square frame fed into image-to-video gets its sides cropped, which would
          // quietly discard whatever the composition put there.
          orientation: 'landscape',
        })
      } catch (error) {
        throw classify(error)
      } finally {
        await Promise.all(references.map((path) => rm(path, { force: true })))
      }
      if (!existsSync(framePath)) throw new MediaProviderError('MEDIA_PROVIDER_INVALID_RESPONSE', false)
    }

    const bytes = await readFile(framePath)
    if (bytes.byteLength === 0) throw new MediaProviderError('MEDIA_PROVIDER_INVALID_RESPONSE', false)
    const { width, height } = frameDimensions(input.request.aspectRatio)
    return [{ bytes, mimeType: 'image/png', width, height }]
  }

  private async materializeReferences(
    input: MediaProviderRequest,
    directory: string,
    digest: string,
  ): Promise<string[]> {
    const usable = input.references.slice(0, this.maxReferenceImages)
    const paths: string[] = []
    for (const [index, reference] of usable.entries()) {
      const path = join(directory, `${digest}-ref-${index}.${extensionFor(reference.mimeType)}`)
      await writeIfAbsent(path, reference.bytes)
      paths.push(path)
    }
    return paths
  }
}

/** Factory-tour boundary: resolves the production/default frame provider in one place. */
export function createFactoryTourFrameProvider(
  options: CodexFrameProviderOptions = {},
): CodexFrameMediaProvider {
  return new CodexFrameMediaProvider(options)
}

async function writeIfAbsent(path: string, bytes: Uint8Array): Promise<void> {
  if (existsSync(path)) return
  const { writeFile } = await import('node:fs/promises')
  await writeFile(path, bytes)
}

function extensionFor(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg'
  if (mimeType === 'image/webp') return 'webp'
  return 'png'
}

/**
 * The declared frame size for the request. The Codex tool does not accept an exact pixel size, so
 * this is the size the downstream video step will normalise to rather than a measurement of the
 * produced file; the assembler rescales every clip to a common frame anyway.
 */
function frameDimensions(aspectRatio: string): { width: number; height: number } {
  if (aspectRatio === '9:16') return { width: 480, height: 854 }
  if (aspectRatio === '1:1') return { width: 720, height: 720 }
  if (aspectRatio === '4:3') return { width: 854, height: 640 }
  if (aspectRatio === '3:4') return { width: 640, height: 854 }
  return { width: 854, height: 480 }
}

function classify(error: unknown): MediaProviderError {
  const message = error instanceof Error ? error.message : ''
  if (/OPENAI_IMAGE_API_KEY_NOT_CONFIGURED/u.test(message)) {
    return new MediaProviderError('MEDIA_PROVIDER_AUTHENTICATION_FAILED', false)
  }
  if (/HTTP_401/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_AUTHENTICATION_FAILED', false)
  if (/HTTP_400/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_INPUT_REJECTED', false)
  if (/HTTP_429/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_THROTTLED', true)
  if (/NO_IMAGE_TOOL/u.test(message)) return new MediaProviderError('MEDIA_PROVIDER_UNAVAILABLE', false)
  if (/REFERENCE_(?:MISSING|LIMIT_EXCEEDED)/u.test(message)) {
    return new MediaProviderError('MEDIA_PROVIDER_INPUT_REJECTED', false)
  }
  if (/timed out|TIMEOUT/iu.test(message)) return new MediaProviderError('MEDIA_PROVIDER_TIMEOUT', true)
  return new MediaProviderError('MEDIA_PROVIDER_UNAVAILABLE', true)
}
