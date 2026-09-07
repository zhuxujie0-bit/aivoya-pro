import { HttpException, InternalServerErrorException } from '@nestjs/common'
import { IdempotencyError, UploadStoreError } from '@aivoya/database'
import { StorageProviderError } from '@aivoya/provider-sdk'

export class UploadHttpError extends HttpException {
  constructor(code: string, status: number) {
    super({ code }, status)
  }
}

export function rethrowUploadError(error: unknown): never {
  if (error instanceof HttpException) throw error
  if (error instanceof IdempotencyError) {
    throw new UploadHttpError(error.code, error.statusCode)
  }
  if (error instanceof UploadStoreError) {
    const status = error.code === 'UPLOAD_NOT_FOUND' ? 404 : 409
    throw new UploadHttpError(error.code, status)
  }
  if (error instanceof StorageProviderError || isStorageError(error)) {
    const code = (error as { code: string }).code
    const status = code === 'STORAGE_NOT_FOUND' ? 404
      : code === 'STORAGE_UPLOAD_NOT_FOUND' ? 409
        : code === 'STORAGE_ABORTED' ? 499
          : 503
    throw new UploadHttpError(code, status)
  }
  throw error instanceof Error ? error : new InternalServerErrorException()
}

export function rethrowUploadCompleteError(error: unknown): never {
  if (error instanceof StorageProviderError || isStorageError(error)) {
    throw new UploadHttpError('UPLOAD_COMPLETE_FAILED', 503)
  }
  rethrowUploadError(error)
}

function isStorageError(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === 'object'
    && 'code' in error
    && typeof error.code === 'string'
    && error.code.startsWith('STORAGE_'),
  )
}
