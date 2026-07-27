import { HttpException } from '@nestjs/common'
import {
  AssetStoreError,
  GenerationStoreError,
  IdempotencyError,
  QuotaError,
} from '@aivoya/database'

export class ContentGenerationHttpError extends HttpException {
  constructor(code: string, status: number) {
    super({ code }, status)
  }
}

export function rethrowContentGenerationError(error: unknown): never {
  if (error instanceof HttpException) throw error
  if (error instanceof IdempotencyError) {
    throw new ContentGenerationHttpError(error.code, error.statusCode)
  }
  if (error instanceof AssetStoreError) {
    if (error.code === 'ASSET_PRODUCT_NOT_FOUND') {
      throw new ContentGenerationHttpError('PRODUCT_NOT_FOUND', 404)
    }
    const status = error.code === 'FOLDER_NOT_FOUND' || error.code === 'ASSET_NOT_FOUND' ? 404 : 409
    throw new ContentGenerationHttpError(error.code, status)
  }
  if (error instanceof GenerationStoreError) {
    const status = error.code === 'GENERATION_NOT_FOUND' ? 404 : 409
    throw new ContentGenerationHttpError(error.code, status)
  }
  if (error instanceof QuotaError && error.code === 'QUOTA_EXCEEDED') {
    throw new ContentGenerationHttpError(error.code, 409)
  }
  throw error
}
