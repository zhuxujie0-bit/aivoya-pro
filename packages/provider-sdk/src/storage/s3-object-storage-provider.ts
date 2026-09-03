import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  UploadPartCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import type { ProviderExecutionContext } from '../provider-adapter.js'
import {
  StorageProviderError,
  type AbortMultipartInput,
  type CompleteMultipartInput,
  type CreateMultipartInput,
  type MultipartHandle,
  type ObjectRef,
  type ObjectStorageProvider,
  type PutObjectInput,
  type SignDownloadInput,
  type SignedDownload,
  type SignedPart,
  type SignPartInput,
  type StoredObject,
} from './object-storage-provider.js'

type CommandSender = Pick<S3Client, 'send'>
type UrlSigner = (client: S3Client, command: UploadPartCommand | GetObjectCommand, options: { expiresIn: number }) => Promise<string>

export interface S3ObjectStorageProviderOptions {
  readonly client: CommandSender
  readonly bucket: string
  readonly now?: () => Date
  readonly signUrl?: UrlSigner
}

export class S3ObjectStorageProvider implements ObjectStorageProvider {
  private readonly client: CommandSender
  private readonly bucket: string
  private readonly now: () => Date
  private readonly signUrl: UrlSigner

  constructor(options: S3ObjectStorageProviderOptions) {
    this.client = options.client
    this.bucket = options.bucket
    this.now = options.now ?? (() => new Date())
    this.signUrl = options.signUrl ?? defaultSignUrl
  }

  async createMultipart(input: CreateMultipartInput, context: ProviderExecutionContext): Promise<MultipartHandle> {
    const output = await this.execute(() => this.client.send(new CreateMultipartUploadCommand({
      Bucket: this.bucket, Key: input.key, ContentType: input.contentType, Metadata: input.metadata,
    }), { abortSignal: context.signal }), context)
    const uploadId = (output as { UploadId?: string }).UploadId
    if (!uploadId) throw new StorageProviderError('STORAGE_INVALID_RESPONSE', false)
    return { key: input.key, uploadId }
  }

  async signPart(input: SignPartInput, context: ProviderExecutionContext): Promise<SignedPart> {
    return this.sign(new UploadPartCommand({
      Bucket: this.bucket, Key: input.key, UploadId: input.uploadId, PartNumber: input.partNumber,
    }), input.expiresInSeconds, context)
  }

  async completeMultipart(input: CompleteMultipartInput, context: ProviderExecutionContext): Promise<StoredObject> {
    await this.execute(() => this.client.send(new CompleteMultipartUploadCommand({
      Bucket: this.bucket,
      Key: input.key,
      UploadId: input.uploadId,
      MultipartUpload: { Parts: input.parts.map((part) => ({ ETag: part.etag, PartNumber: part.partNumber })) },
    }), { abortSignal: context.signal }), context)
    return this.headObject(input, context)
  }

  async abortMultipart(input: AbortMultipartInput, context: ProviderExecutionContext): Promise<void> {
    await this.execute(() => this.client.send(new AbortMultipartUploadCommand({
      Bucket: this.bucket, Key: input.key, UploadId: input.uploadId,
    }), { abortSignal: context.signal }), context)
  }

  async headObject(input: ObjectRef, context: ProviderExecutionContext): Promise<StoredObject> {
    const output = await this.execute(() => this.client.send(new HeadObjectCommand({
      Bucket: this.bucket, Key: input.key,
    }), { abortSignal: context.signal }), context) as {
      ContentLength?: number; ETag?: string; ContentType?: string; LastModified?: Date; Metadata?: Record<string, string>
    }
    if (output.ContentLength === undefined) throw new StorageProviderError('STORAGE_INVALID_RESPONSE', false)
    return {
      key: input.key,
      size: BigInt(output.ContentLength),
      etag: output.ETag,
      contentType: output.ContentType,
      lastModified: output.LastModified,
      metadata: output.Metadata ?? {},
    }
  }

  async getObject(input: ObjectRef, context: ProviderExecutionContext): Promise<ReadableStream<Uint8Array>> {
    const output = await this.execute(() => this.client.send(new GetObjectCommand({
      Bucket: this.bucket, Key: input.key,
    }), { abortSignal: context.signal }), context) as { Body?: { transformToWebStream?: () => ReadableStream<Uint8Array> } | ReadableStream<Uint8Array> }
    const body = output.Body
    if (!body) throw new StorageProviderError('STORAGE_INVALID_RESPONSE', false)
    if ('transformToWebStream' in body && body.transformToWebStream) return body.transformToWebStream()
    if (body instanceof ReadableStream) return body
    throw new StorageProviderError('STORAGE_INVALID_RESPONSE', false)
  }

  async putObject(input: PutObjectInput, context: ProviderExecutionContext): Promise<StoredObject> {
    await this.execute(() => this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
      Metadata: input.metadata,
    }), { abortSignal: context.signal }), context)
    return this.headObject(input, context)
  }

  async signDownload(input: SignDownloadInput, context: ProviderExecutionContext): Promise<SignedDownload> {
    const dispositionType = input.disposition ?? 'attachment'
    const disposition = input.filename
      ? `${dispositionType}; filename*=UTF-8''${encodeURIComponent(input.filename)}`
      : undefined
    return this.sign(new GetObjectCommand({
      Bucket: this.bucket, Key: input.key, ResponseContentDisposition: disposition,
    }), input.expiresInSeconds, context)
  }

  async deleteObject(input: ObjectRef, context: ProviderExecutionContext): Promise<void> {
    await this.execute(() => this.client.send(new DeleteObjectCommand({
      Bucket: this.bucket, Key: input.key,
    }), { abortSignal: context.signal }), context)
  }

  private async sign(command: UploadPartCommand | GetObjectCommand, expiresIn: number, context: ProviderExecutionContext): Promise<SignedPart | SignedDownload> {
    if (context.signal.aborted) throw new StorageProviderError('STORAGE_ABORTED', false)
    try {
      const url = await this.signUrl(this.client as S3Client, command, { expiresIn })
      return { url, expiresAt: new Date(this.now().getTime() + expiresIn * 1000) }
    } catch (error) {
      throw mapStorageError(error)
    }
  }

  private async execute<T>(operation: () => Promise<T>, context: ProviderExecutionContext): Promise<T> {
    if (context.signal.aborted) throw new StorageProviderError('STORAGE_ABORTED', false)
    try {
      return await operation()
    } catch (error) {
      throw mapStorageError(error)
    }
  }
}

const defaultSignUrl: UrlSigner = (client, command, options) => command instanceof UploadPartCommand
  ? getSignedUrl(client, command, options)
  : getSignedUrl(client, command, options)

function mapStorageError(error: unknown): StorageProviderError {
  if (error instanceof StorageProviderError) return error
  const value = error as { name?: string; Code?: string; code?: string; $metadata?: { httpStatusCode?: number } }
  const name = value.name ?? value.Code ?? value.code ?? ''
  const status = value.$metadata?.httpStatusCode
  if (name === 'AbortError') return new StorageProviderError('STORAGE_ABORTED', false, { cause: error })
  if (/timeout/iu.test(name)) return new StorageProviderError('STORAGE_TIMEOUT', true, { cause: error })
  if (name === 'NoSuchUpload') return new StorageProviderError('STORAGE_UPLOAD_NOT_FOUND', false, { cause: error })
  if (name === 'NoSuchKey' || status === 404) return new StorageProviderError('STORAGE_NOT_FOUND', false, { cause: error })
  if (status === 401 || status === 403 || /credential|signature/iu.test(name)) {
    return new StorageProviderError('STORAGE_AUTHENTICATION_FAILED', false, { cause: error })
  }
  if (status === 429 || /throttl|slowdown/iu.test(name)) {
    return new StorageProviderError('STORAGE_THROTTLED', true, { cause: error })
  }
  return new StorageProviderError('STORAGE_UNAVAILABLE', true, { cause: error })
}
