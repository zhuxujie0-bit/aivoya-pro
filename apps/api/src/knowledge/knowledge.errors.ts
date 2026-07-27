import { HttpException } from '@nestjs/common'
import { IdempotencyError, KnowledgeStoreError } from '@aivoya/database'

export class KnowledgeHttpError extends HttpException {
  constructor(code: string, status: number) { super({ code }, status) }
}

export function rethrowKnowledgeError(error: unknown): never {
  if (error instanceof HttpException) throw error
  if (error instanceof IdempotencyError) throw new KnowledgeHttpError(error.code, error.statusCode)
  if (error instanceof KnowledgeStoreError) {
    const notFound = new Set([
      'KNOWLEDGE_NOT_FOUND',
      'KNOWLEDGE_EVIDENCE_NOT_FOUND',
      'KNOWLEDGE_TARGET_VERSION_NOT_FOUND',
    ])
    throw new KnowledgeHttpError(error.code, notFound.has(error.code) ? 404 : 409)
  }
  if (error instanceof RangeError && ['INVALID_CURSOR', 'INVALID_LIMIT'].includes(error.message)) {
    throw new KnowledgeHttpError(error.message, 400)
  }
  throw error
}
