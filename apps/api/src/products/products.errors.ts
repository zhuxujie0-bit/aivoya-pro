import { HttpException } from '@nestjs/common'
import { IdempotencyError, ProductStoreError } from '@aivoya/database'

export class ProductHttpError extends HttpException {
  constructor(code: string, status: number) { super({ code }, status) }
}

export function rethrowProductError(error: unknown): never {
  if (error instanceof HttpException) throw error
  if (error instanceof IdempotencyError) throw new ProductHttpError(error.code, error.statusCode)
  if (error instanceof ProductStoreError) {
    const status = error.code === 'PRODUCT_NOT_FOUND' || error.code === 'UPLOAD_NOT_FOUND' ? 404 : 409
    throw new ProductHttpError(error.code, status)
  }
  if (error instanceof RangeError && error.message === 'INVALID_CURSOR') {
    throw new ProductHttpError('INVALID_CURSOR', 400)
  }
  throw error
}
