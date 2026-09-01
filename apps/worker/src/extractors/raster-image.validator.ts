import { DocumentExtractionError } from './extractor.types.js'

export function validateRasterImage(mimeType: string, bytes: Uint8Array): void {
  if (mimeType === 'image/png') return validatePng(bytes)
  if (mimeType === 'image/jpeg') return validateJpeg(bytes)
  if (mimeType === 'image/webp') return validateWebp(bytes)
  throw new DocumentExtractionError('UNSUPPORTED_MIME')
}

function validatePng(bytes: Uint8Array): void {
  if (bytes.byteLength < 45) invalid()
  const view = dataView(bytes)
  let offset = 8
  let chunks = 0
  let sawHeader = false
  let sawImageData = false
  let sawEnd = false
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false)
    const dataStart = offset + 8
    const crcOffset = dataStart + length
    const next = crcOffset + 4
    if (next > bytes.byteLength) invalid()
    const type = ascii(bytes, offset + 4, 4)
    const actualCrc = crc32(bytes.subarray(offset + 4, crcOffset))
    if (view.getUint32(crcOffset, false) !== actualCrc) invalid()
    if (chunks === 0 && (type !== 'IHDR' || length !== 13)) invalid()
    if (type === 'IHDR') {
      if (sawHeader || length !== 13) invalid()
      sawHeader = true
      if (view.getUint32(dataStart, false) === 0 || view.getUint32(dataStart + 4, false) === 0) invalid()
    } else if (type === 'IDAT') {
      if (!sawHeader || sawEnd) invalid()
      sawImageData = true
    } else if (type === 'IEND') {
      if (length !== 0 || !sawImageData || sawEnd || next !== bytes.byteLength) invalid()
      sawEnd = true
    }
    chunks += 1
    offset = next
    if (sawEnd) break
  }
  if (!sawHeader || !sawImageData || !sawEnd || offset !== bytes.byteLength) invalid()
}

function validateJpeg(bytes: Uint8Array): void {
  if (bytes.byteLength < 8 || bytes[0] !== 0xff || bytes[1] !== 0xd8) invalid()
  let offset = 2
  let sawFrame = false
  let sawScan = false
  while (offset < bytes.byteLength) {
    if (bytes[offset] !== 0xff) invalid()
    const markerStart = offset
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.byteLength) invalid()
    const marker = bytes[offset++]!
    if (marker === 0xd9) {
      if (!sawFrame || !sawScan || offset !== bytes.byteLength) invalid()
      return
    }
    if (marker === 0x00 || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) invalid()
    if (offset + 2 > bytes.byteLength) invalid()
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!
    if (length < 2 || offset + length > bytes.byteLength) invalid()
    if (isStartOfFrame(marker)) sawFrame = true
    if (marker !== 0xda) {
      offset += length
      continue
    }
    sawScan = true
    offset += length
    while (offset < bytes.byteLength) {
      if (bytes[offset] !== 0xff) {
        offset += 1
        continue
      }
      let next = offset + 1
      while (next < bytes.byteLength && bytes[next] === 0xff) next += 1
      if (next >= bytes.byteLength) invalid()
      const scanMarker = bytes[next]!
      if (scanMarker === 0x00 || (scanMarker >= 0xd0 && scanMarker <= 0xd7)) {
        offset = next + 1
        continue
      }
      break
    }
    if (offset === markerStart) invalid()
  }
  invalid()
}

function validateWebp(bytes: Uint8Array): void {
  if (bytes.byteLength < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') invalid()
  const view = dataView(bytes)
  const declaredLength = view.getUint32(4, true) + 8
  if (declaredLength !== bytes.byteLength) invalid()
  let offset = 12
  let sawImage = false
  while (offset + 8 <= bytes.byteLength) {
    const type = ascii(bytes, offset, 4)
    const length = view.getUint32(offset + 4, true)
    const paddedLength = length + (length & 1)
    const next = offset + 8 + paddedLength
    if (next > bytes.byteLength) invalid()
    if (type === 'VP8 ' || type === 'VP8L' || type === 'VP8X') sawImage = true
    offset = next
  }
  if (!sawImage || offset !== bytes.byteLength) invalid()
}

function isStartOfFrame(marker: number): boolean {
  return (marker >= 0xc0 && marker <= 0xc3)
    || (marker >= 0xc5 && marker <= 0xc7)
    || (marker >= 0xc9 && marker <= 0xcb)
    || (marker >= 0xcd && marker <= 0xcf)
}

function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function invalid(): never {
  throw new DocumentExtractionError('INVALID_DOCUMENT')
}
