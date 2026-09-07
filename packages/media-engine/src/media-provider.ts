import type { PromptSpec } from './prompt-spec.js'
import type { FactoryTourMediaRequest } from './video/factory-tour-contract.js'

export type MediaReferenceInput = Readonly<{
  sha256: string
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  bytes: Uint8Array
}>

export type GeneratedMediaObject = Readonly<{
  bytes: Uint8Array
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/webm'
  /**
   * Provider metadata; video providers may report nominal requested dimensions. Final assembled
   * artifacts must use an independent inspector for actual container dimensions.
   */
  width: number
  height: number
  durationMs?: number
}>

export type MediaProviderRequest = Readonly<{
  request: FactoryTourMediaRequest
  promptSpec: PromptSpec
  references: readonly MediaReferenceInput[]
  /**
   * Stable across Worker retries. A live adapter must make submission idempotent for this key or
   * refuse configuration; silently resubmitting a paid generation is outside this contract.
   */
  idempotencyKey: string
  signal: AbortSignal
}>

export type MediaProviderErrorCode =
  | 'MEDIA_PROVIDER_ABORTED'
  | 'MEDIA_PROVIDER_AUTHENTICATION_FAILED'
  | 'MEDIA_PROVIDER_IDEMPOTENCY_UNSUPPORTED'
  | 'MEDIA_PROVIDER_INPUT_REJECTED'
  | 'MEDIA_PROVIDER_INVALID_RESPONSE'
  | 'MEDIA_PROVIDER_THROTTLED'
  | 'MEDIA_PROVIDER_TIMEOUT'
  | 'MEDIA_PROVIDER_UNAVAILABLE'

export class MediaProviderError extends Error {
  constructor(
    readonly code: MediaProviderErrorCode,
    readonly retryable: boolean,
    options?: ErrorOptions,
  ) {
    super(code, options)
    this.name = 'MediaProviderError'
  }
}

export interface MediaProvider {
  readonly providerKey: string
  readonly model: string
  /** Maximum image references this adapter can faithfully send; explicit refs beyond it fail closed. */
  readonly maxReferenceImages: number
  generate(input: MediaProviderRequest): Promise<readonly GeneratedMediaObject[]>
}
