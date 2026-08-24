import { HttpException } from '@nestjs/common'
import {
  IdempotencyError,
  ImportBatchStoreError,
} from '@aivoya/database'

export class LeadsHttpError extends HttpException {
  constructor(readonly code: string, status: number) {
    super({ code }, status)
  }
}

export function rethrowLeadsError(error: unknown): never {
  if (error instanceof IdempotencyError) throw new LeadsHttpError(error.code, error.statusCode)
  if (error instanceof ImportBatchStoreError) {
    const status = error.code === 'IMPORT_BATCH_PAYLOAD_MISMATCH'
      ? 409
      : error.code === 'IMPORT_BATCH_EXPIRED' ? 410 : 404
    throw new LeadsHttpError(error.code, status)
  }
  if (error instanceof RangeError && error.message === 'INVALID_CURSOR') {
    throw new LeadsHttpError('INVALID_CURSOR', 400)
  }
  throw error
}
