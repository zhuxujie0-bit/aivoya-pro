import { createHash } from 'node:crypto'
import { extname } from 'node:path'

import { fileTypeFromBuffer } from 'file-type'

export type FileInspectionErrorCode =
  | 'FILE_TOO_LARGE'
  | 'FILE_EMPTY'
  | 'FILE_TYPE_UNSUPPORTED'
  | 'FILE_TYPE_MISMATCH'
  | 'FILE_SIZE_MISMATCH'

export class FileInspectionError extends Error {
  constructor(readonly code: FileInspectionErrorCode) {
    super(code)
    this.name = 'FileInspectionError'
  }
}

export interface FileInspectionLimits {
  readonly maxBytes: number
  readonly originalName: string
  readonly declaredMimeType: string
  readonly expectedSize?: bigint
  readonly sampleBytes?: number
}

export interface InspectedObject {
  readonly mimeType: string
  readonly size: bigint
  readonly sha256: string
}

const supportedExtensions = new Map<string, readonly string[]>([
  ['application/pdf', ['.pdf']],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ['.docx']],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ['.xlsx']],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', ['.pptx']],
  ['image/png', ['.png']],
  ['image/jpeg', ['.jpg', '.jpeg']],
  ['image/webp', ['.webp']],
  ['video/mp4', ['.mp4']],
])

export async function inspectObject(
  stream: ReadableStream<Uint8Array>,
  limits: FileInspectionLimits,
): Promise<InspectedObject> {
  if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes <= 0) {
    throw new TypeError('maxBytes must be a positive safe integer')
  }

  const reader = stream.getReader()
  const hash = createHash('sha256')
  const sampleLimit = Math.min(limits.sampleBytes ?? 65_536, limits.maxBytes)
  const samples: Uint8Array[] = []
  let sampled = 0
  let size = 0n

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += BigInt(value.byteLength)
      if (size > BigInt(limits.maxBytes)) {
        await reader.cancel('FILE_TOO_LARGE')
        throw new FileInspectionError('FILE_TOO_LARGE')
      }
      hash.update(value)
      if (sampled < sampleLimit) {
        const slice = value.subarray(0, Math.min(value.byteLength, sampleLimit - sampled))
        samples.push(slice)
        sampled += slice.byteLength
      }
    }
  } finally {
    reader.releaseLock()
  }

  if (size === 0n) throw new FileInspectionError('FILE_EMPTY')
  if (limits.expectedSize !== undefined && size !== limits.expectedSize) {
    throw new FileInspectionError('FILE_SIZE_MISMATCH')
  }

  const sample = concatenate(samples, sampled)
  const mimeType = (await fileTypeFromBuffer(sample))?.mime
  const extensions = mimeType ? supportedExtensions.get(mimeType) : undefined
  if (!mimeType || !extensions) throw new FileInspectionError('FILE_TYPE_UNSUPPORTED')

  const extension = extname(limits.originalName).toLowerCase()
  if (!extensions.includes(extension) || limits.declaredMimeType.toLowerCase() !== mimeType) {
    throw new FileInspectionError('FILE_TYPE_MISMATCH')
  }

  return { mimeType, size, sha256: hash.digest('hex') }
}

function concatenate(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}
