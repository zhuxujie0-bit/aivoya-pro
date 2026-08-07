import { MAX_TOTAL_ATTACHMENT_BYTES } from '../lib/email/attachment-rules'

const MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024

export const MAX_EMAIL_MULTIPART_REQUEST_BYTES = MAX_TOTAL_ATTACHMENT_BYTES + MULTIPART_OVERHEAD_BYTES

export class RequestBodyTooLargeError extends Error {
  constructor() {
    super('请求内容超过 252 MB 限制。')
    this.name = 'RequestBodyTooLargeError'
  }
}

export function assertRequestLength(contentLength: string | undefined): void {
  if (!contentLength) return
  const parsed = Number(contentLength)
  if (Number.isFinite(parsed) && parsed > MAX_EMAIL_MULTIPART_REQUEST_BYTES) {
    throw new RequestBodyTooLargeError()
  }
}

export function appendRequestChunk(currentBytes: number, chunkBytes: number): number {
  const nextBytes = currentBytes + chunkBytes
  if (nextBytes > MAX_EMAIL_MULTIPART_REQUEST_BYTES) throw new RequestBodyTooLargeError()
  return nextBytes
}
