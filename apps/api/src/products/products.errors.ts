import { HttpException } from '@nestjs/common'
import { IdempotencyError, ProductJobStoreError, ProductStoreError, QuotaError } from '@aivoya/database'

export class ProductHttpError extends HttpException {
  constructor(code: string, status: number) { super({ code }, status) }
}

export function rethrowProductError(error: unknown): never {
  if (error instanceof HttpException) throw error
  if (error instanceof IdempotencyError) throw new ProductHttpError(error.code, error.statusCode)
  if (error instanceof ProductStoreError) {
    const status = error.code === 'PRODUCT_NOT_FOUND' || error.code === 'UPLOAD_NOT_FOUND' || error.code === 'PRODUCT_FILE_NOT_FOUND' ? 404 : 409
    throw new ProductHttpError(error.code, status)
  }
  if (error instanceof ProductJobStoreError) {
    if (error.code === 'PRODUCT_FILE_UNAVAILABLE') throw new ProductHttpError('PARSE_INPUT_INVALID', 409)
    const status = error.code === 'PRODUCT_NOT_FOUND' || error.code === 'PRODUCT_FILE_NOT_FOUND' ? 404 : 409
    throw new ProductHttpError(error.code, status)
  }
  if (error instanceof QuotaError && error.code === 'QUOTA_EXCEEDED') {
    throw new ProductHttpError(error.code, 409)
  }
  if (error instanceof QuotaError && error.code === 'QUOTA_BUCKET_NOT_FOUND') {
    throw new ProductHttpError('PRODUCT_PARSE_NOT_ENTITLED', 409)
  }
  if (error instanceof RangeError && error.message === 'INVALID_CURSOR') {
    throw new ProductHttpError('INVALID_CURSOR', 400)
  }
  throw error
}
