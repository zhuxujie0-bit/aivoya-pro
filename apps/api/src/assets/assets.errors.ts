import { HttpException, InternalServerErrorException } from '@nestjs/common'
import { AssetStoreError, IdempotencyError } from '@aivoya/database'
import { StorageProviderError } from '@aivoya/provider-sdk'

export class AssetHttpError extends HttpException {
  constructor(code: string, status: number) { super({ code }, status) }
}

export function rethrowAssetError(error: unknown): never {
  if (error instanceof HttpException) throw error
  if (error instanceof IdempotencyError) throw new AssetHttpError(error.code, error.statusCode)
  if (error instanceof AssetStoreError) {
    const mapped = mapStoreError(error.code)
    throw new AssetHttpError(mapped.code, mapped.status)
  }
  if (error instanceof RangeError && error.message === 'INVALID_CURSOR') {
    throw new AssetHttpError('INVALID_CURSOR', 400)
  }
  if (error instanceof StorageProviderError || isStorageError(error)) {
    const code = (error as { code: string }).code
    const status = code === 'STORAGE_NOT_FOUND' ? 404
      : code === 'STORAGE_ABORTED' ? 499
        : 503
    throw new AssetHttpError(code, status)
  }
  throw error instanceof Error ? error : new InternalServerErrorException()
}

function mapStoreError(code: AssetStoreError['code']): { code: string; status: number } {
  if (code === 'FOLDER_NOT_FOUND') return { code, status: 404 }
  if (code === 'ASSET_NOT_FOUND') return { code, status: 404 }
  if (code === 'ASSET_PRODUCT_NOT_FOUND') return { code: 'PRODUCT_NOT_FOUND', status: 404 }
  if (code === 'ASSET_UPLOAD_NOT_FOUND') return { code: 'UPLOAD_NOT_FOUND', status: 404 }
  if (code === 'ASSET_INVALID' || code === 'FOLDER_INVALID') return { code, status: 400 }
  if (code === 'ASSET_UPLOAD_STATE_CONFLICT') return { code: 'UPLOAD_STATE_CONFLICT', status: 409 }
  if (code === 'ASSET_UPLOAD_ALREADY_CONSUMED') return { code, status: 409 }
  if (code === 'ASSET_NOT_ARCHIVED' || code === 'ASSET_RESTORE_STATUS_UNKNOWN') return { code, status: 409 }
  return { code, status: 409 }
}

function isStorageError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error
    && typeof error.code === 'string' && error.code.startsWith('STORAGE_'))
}
