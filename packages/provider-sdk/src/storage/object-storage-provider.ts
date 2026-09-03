import type { ProviderExecutionContext } from '../provider-adapter.js'

export interface CreateMultipartInput {
  readonly key: string
  readonly contentType: string
  readonly metadata?: Readonly<Record<string, string>>
}

export interface MultipartHandle { readonly key: string; readonly uploadId: string }
export interface SignPartInput extends MultipartHandle { readonly partNumber: number; readonly expiresInSeconds: number }
export interface SignedPart { readonly url: string; readonly expiresAt: Date }
export interface CompletedPart { readonly partNumber: number; readonly etag: string }
export interface CompleteMultipartInput extends MultipartHandle { readonly parts: readonly CompletedPart[] }
export type AbortMultipartInput = MultipartHandle
export interface ObjectRef { readonly key: string }
export interface PutObjectInput extends ObjectRef {
  readonly body: Uint8Array
  readonly contentType: string
  readonly metadata?: Readonly<Record<string, string>>
}
export interface StoredObject {
  readonly key: string
  readonly size: bigint
  readonly etag: string | undefined
  readonly contentType: string | undefined
  readonly lastModified: Date | undefined
  readonly metadata: Readonly<Record<string, string>>
}
export interface SignDownloadInput extends ObjectRef {
  readonly expiresInSeconds: number
  readonly filename?: string
  /** `inline`（默认）用于浏览器内预览（img/video/iframe src）；`attachment` 用于显式下载按钮，强制浏览器另存为。 */
  readonly disposition?: 'inline' | 'attachment'
}
export interface SignedDownload { readonly url: string; readonly expiresAt: Date }

export type StorageProviderErrorCode =
  | 'STORAGE_NOT_FOUND'
  | 'STORAGE_UPLOAD_NOT_FOUND'
  | 'STORAGE_ABORTED'
  | 'STORAGE_TIMEOUT'
  | 'STORAGE_AUTHENTICATION_FAILED'
  | 'STORAGE_THROTTLED'
  | 'STORAGE_UNAVAILABLE'
  | 'STORAGE_INVALID_RESPONSE'

export class StorageProviderError extends Error {
  constructor(
    readonly code: StorageProviderErrorCode,
    readonly retryable: boolean,
    options?: ErrorOptions,
  ) {
    super(code, options)
    this.name = 'StorageProviderError'
  }
}

export interface ObjectStorageProvider {
  createMultipart(input: CreateMultipartInput, context: ProviderExecutionContext): Promise<MultipartHandle>
  signPart(input: SignPartInput, context: ProviderExecutionContext): Promise<SignedPart>
  completeMultipart(input: CompleteMultipartInput, context: ProviderExecutionContext): Promise<StoredObject>
  abortMultipart(input: AbortMultipartInput, context: ProviderExecutionContext): Promise<void>
  headObject(input: ObjectRef, context: ProviderExecutionContext): Promise<StoredObject>
  getObject(input: ObjectRef, context: ProviderExecutionContext): Promise<ReadableStream<Uint8Array>>
  /** Optional because legacy test/demonstration providers are read-only. */
  putObject?(input: PutObjectInput, context: ProviderExecutionContext): Promise<StoredObject>
  signDownload(input: SignDownloadInput, context: ProviderExecutionContext): Promise<SignedDownload>
  deleteObject(input: ObjectRef, context: ProviderExecutionContext): Promise<void>
}
