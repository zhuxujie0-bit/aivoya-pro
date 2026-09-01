import { createHash } from 'node:crypto'
import { extname } from 'node:path'

import { detectOleDoc } from '@mdgate/containers'
import { PRODUCT_MATERIAL_MAX_INPUT_BYTES } from '@aivoya/contracts/products'
import { fileTypeFromBuffer } from 'file-type'

export type FileInspectionErrorCode =
  | 'FILE_TOO_LARGE'
  | 'FILE_EMPTY'
  | 'FILE_TYPE_UNSUPPORTED'
  | 'FILE_TYPE_MISMATCH'
  | 'FILE_SIZE_MISMATCH'
  | 'FILE_HASH_MISMATCH'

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
  ['application/msword', ['.doc']],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ['.docx']],
  ['application/vnd.ms-excel', ['.xls']],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ['.xlsx']],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', ['.pptx']],
  ['image/png', ['.png']],
  ['image/jpeg', ['.jpg', '.jpeg']],
  ['image/webp', ['.webp']],
  ['video/mp4', ['.mp4']],
  ['video/quicktime', ['.mov']],
  ['text/plain', ['.txt']],
  ['text/csv', ['.csv']],
  ['application/zip', ['.zip']],
])

export function isSupportedUploadDeclaration(originalName: string, declaredMimeType: string): boolean {
  const extensions = supportedExtensions.get(declaredMimeType.toLowerCase())
  return extensions?.includes(extname(originalName).toLowerCase()) ?? false
}

export async function inspectObject(
  stream: ReadableStream<Uint8Array>,
  limits: FileInspectionLimits,
): Promise<InspectedObject> {
  if (!Number.isSafeInteger(limits.maxBytes) || limits.maxBytes <= 0) {
    throw new TypeError('maxBytes must be a positive safe integer')
  }

  const reader = stream.getReader()
  const hash = createHash('sha256')
  const declaredMimeType = limits.declaredMimeType.toLowerCase()
  const legacyOffice = declaredMimeType === 'application/msword' || declaredMimeType === 'application/vnd.ms-excel'
  const sampleLimit = Math.min(
    limits.sampleBytes ?? (legacyOffice ? PRODUCT_MATERIAL_MAX_INPUT_BYTES : 65_536),
    limits.maxBytes,
    legacyOffice ? PRODUCT_MATERIAL_MAX_INPUT_BYTES : limits.maxBytes,
  )
  const samples: Uint8Array[] = []
  const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
  let sampled = 0
  let size = 0n
  let utf8Valid = true
  let forbiddenTextControl = false
  let encryptedZipEntry = false
  let archiveScanTail: Uint8Array<ArrayBufferLike> = new Uint8Array()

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
      if (utf8Valid) {
        try {
          forbiddenTextControl ||= hasForbiddenTextControl(utf8Decoder.decode(value, { stream: true }))
        } catch {
          utf8Valid = false
        }
      }
      encryptedZipEntry ||= containsEncryptedZipHeader(archiveScanTail, value)
      archiveScanTail = trailingBytes(value, 7)
      if (sampled < sampleLimit) {
        const slice = value.subarray(0, Math.min(value.byteLength, sampleLimit - sampled))
        samples.push(slice)
        sampled += slice.byteLength
      }
    }
  } finally {
    reader.releaseLock()
  }

  if (utf8Valid) {
    try {
      forbiddenTextControl ||= hasForbiddenTextControl(utf8Decoder.decode())
    } catch {
      utf8Valid = false
    }
  }

  if (size === 0n) throw new FileInspectionError('FILE_EMPTY')
  if (legacyOffice && size > BigInt(PRODUCT_MATERIAL_MAX_INPUT_BYTES)) {
    throw new FileInspectionError('FILE_TOO_LARGE')
  }
  if (limits.expectedSize !== undefined && size !== limits.expectedSize) {
    throw new FileInspectionError('FILE_SIZE_MISMATCH')
  }

  const sample = concatenate(samples, sampled)
  const signatureMimeType = (await fileTypeFromBuffer(sample))?.mime
  const oleKind = signatureMimeType === 'application/x-cfb' ? detectOleDoc(sample) : undefined
  const detectedMimeType = oleKind === 'doc'
    ? 'application/msword'
    : oleKind === 'xls'
      ? 'application/vnd.ms-excel'
      : signatureMimeType
  const mimeType = detectedMimeType
    ?? (utf8Valid && !forbiddenTextControl && (declaredMimeType === 'text/plain' || declaredMimeType === 'text/csv')
      ? declaredMimeType
      : undefined)
  const extensions = mimeType ? supportedExtensions.get(mimeType) : undefined
  if (!mimeType || !extensions) throw new FileInspectionError('FILE_TYPE_UNSUPPORTED')
  if (mimeType === 'application/zip' && encryptedZipEntry) {
    throw new FileInspectionError('FILE_TYPE_UNSUPPORTED')
  }

  if (!isSupportedUploadDeclaration(limits.originalName, declaredMimeType) || declaredMimeType !== mimeType) {
    throw new FileInspectionError('FILE_TYPE_MISMATCH')
  }

  return { mimeType, size, sha256: hash.digest('hex') }
}

function hasForbiddenTextControl(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return (codePoint < 32 && codePoint !== 9 && codePoint !== 10 && codePoint !== 13) || codePoint === 127
  })
}

function containsEncryptedZipHeader(tail: Uint8Array, chunk: Uint8Array): boolean {
  const bytes = new Uint8Array(tail.byteLength + chunk.byteLength)
  bytes.set(tail)
  bytes.set(chunk, tail.byteLength)
  for (let offset = 0; offset + 7 < bytes.byteLength; offset += 1) {
    if (bytes[offset] === 0x50 && bytes[offset + 1] === 0x4b
      && bytes[offset + 2] === 0x03 && bytes[offset + 3] === 0x04) {
      const flags = bytes[offset + 6]! | (bytes[offset + 7]! << 8)
      if ((flags & 1) === 1) return true
    }
  }
  return false
}

function trailingBytes(value: Uint8Array, length: number): Uint8Array {
  return value.slice(Math.max(0, value.byteLength - length))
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
