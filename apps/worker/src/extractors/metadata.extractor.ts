import { cooperativeCheckpoint, DocumentExtractionError, type UnnumberedSegment } from './extractor.types.js'

export async function extractMetadata(
  mimeType: string,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<readonly UnnumberedSegment[]> {
  if (mimeType.startsWith('image/')) return [await imageMetadata(mimeType, bytes, signal)]
  if (mimeType === 'video/mp4' || mimeType === 'video/quicktime') return [await videoMetadata(mimeType, bytes, signal)]
  throw new DocumentExtractionError('UNSUPPORTED_MIME')
}

async function imageMetadata(mimeType: string, bytes: Uint8Array, signal: AbortSignal): Promise<UnnumberedSegment> {
  const dimensions = mimeType === 'image/png' ? pngDimensions(bytes)
    : mimeType === 'image/jpeg' ? await jpegDimensions(bytes, signal)
      : mimeType === 'image/webp' ? webpDimensions(bytes)
        : undefined
  if (!dimensions) throw new DocumentExtractionError('INVALID_DOCUMENT')
  const format = mimeType === 'image/png' ? 'PNG' : mimeType === 'image/jpeg' ? 'JPEG' : 'WebP'
  return {
    text: `Image metadata: format ${format}; width ${dimensions.width} px; height ${dimensions.height} px`,
    locator: { type: 'METADATA', mediaType: 'IMAGE' },
  }
}

async function videoMetadata(mimeType: string, bytes: Uint8Array, signal: AbortSignal): Promise<UnnumberedSegment> {
  const duration = await findMovieDuration(bytes, signal)
  if (duration === undefined) throw new DocumentExtractionError('INVALID_DOCUMENT')
  return {
    text: `Video metadata: format ${mimeType === 'video/quicktime' ? 'MOV' : 'MP4'}; duration ${duration} ms`,
    locator: { type: 'METADATA', mediaType: 'VIDEO' },
  }
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.byteLength < 24 || ascii(bytes, 12, 4) !== 'IHDR') return undefined
  return positiveDimensions(readUint32(bytes, 16), readUint32(bytes, 20))
}

async function jpegDimensions(bytes: Uint8Array, signal: AbortSignal): Promise<{ width: number; height: number } | undefined> {
  let offset = 2
  let markers = 0
  while (offset + 9 < bytes.byteLength) {
    if (markers++ > 0 && (markers & 4_095) === 0) await cooperativeCheckpoint(signal)
    if (bytes[offset] !== 0xff) return undefined
    const marker = bytes[offset + 1]!
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2
      continue
    }
    const length = readUint16(bytes, offset + 2)
    if (length < 2 || offset + 2 + length > bytes.byteLength) return undefined
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return positiveDimensions(readUint16(bytes, offset + 7), readUint16(bytes, offset + 5))
    }
    offset += 2 + length
  }
  return undefined
}

function webpDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  const kind = ascii(bytes, 12, 4)
  if (kind === 'VP8X' && bytes.byteLength >= 30) {
    return positiveDimensions(readUint24LittleEndian(bytes, 24) + 1, readUint24LittleEndian(bytes, 27) + 1)
  }
  if (kind === 'VP8L' && bytes.byteLength >= 25 && bytes[20] === 0x2f) {
    const bits = (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0
    return positiveDimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
  }
  if (kind === 'VP8 ' && bytes.byteLength >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return positiveDimensions(readUint16LittleEndian(bytes, 26) & 0x3fff, readUint16LittleEndian(bytes, 28) & 0x3fff)
  }
  return undefined
}

async function findMovieDuration(bytes: Uint8Array, signal: AbortSignal): Promise<number | undefined> {
  let inspected = 0
  for (const atom of atoms(bytes, 0, bytes.byteLength)) {
    if (inspected++ > 0 && (inspected & 4_095) === 0) await cooperativeCheckpoint(signal)
    if (atom.type !== 'moov') continue
    for (const child of atoms(bytes, atom.start + 8, atom.end)) {
      if (inspected++ > 0 && (inspected & 4_095) === 0) await cooperativeCheckpoint(signal)
      if (child.type !== 'mvhd') continue
      const payload = child.start + 8
      const version = bytes[payload]
      if (version === 0 && payload + 20 <= child.end) {
        const timescale = readUint32(bytes, payload + 12)
        const duration = readUint32(bytes, payload + 16)
        if (timescale > 0) return Math.round(duration * 1000 / timescale)
      }
      if (version === 1 && payload + 32 <= child.end) {
        const timescale = readUint32(bytes, payload + 20)
        const duration = readUint64(bytes, payload + 24)
        if (timescale > 0 && duration !== undefined) return Math.round(duration * 1000 / timescale)
      }
    }
  }
  return undefined
}

function* atoms(bytes: Uint8Array, start: number, end: number): Generator<{ type: string; start: number; end: number }> {
  let offset = start
  while (offset + 8 <= end) {
    const size = readUint32(bytes, offset)
    if (size < 8 || offset + size > end) break
    yield { type: ascii(bytes, offset + 4, 4), start: offset, end: offset + size }
    offset += size
  }
}

function positiveDimensions(width: number, height: number): { width: number; height: number } | undefined {
  return width > 0 && height > 0 ? { width, height } : undefined
}

function readUint16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!
}

function readUint16LittleEndian(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0)
}

function readUint64(bytes: Uint8Array, offset: number): number | undefined {
  const value = new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getBigUint64(0)
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}
