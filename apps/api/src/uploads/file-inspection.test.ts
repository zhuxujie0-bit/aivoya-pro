import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { inspectObject, isSupportedUploadDeclaration } from './file-inspection.js'

const encoder = new TextEncoder()
const zipBytes = Buffer.from(
  'UEsDBAoAAAAAAI6a9lzRg9W5EQAAABEAAAAKABwAcmVhZG1lLnR4dFVUCQADfKdganynYGp1eAsAAQT1AQAABBQAAABzYWZlIGFyY2hpdmUgdGV4dFBLAQIeAwoAAAAAAI6a9lzRg9W5EQAAABEAAAAKABgAAAAAAAEAAACkgQAAAAByZWFkbWUudHh0VVQFAAN8p2BqdXgLAAEE9QEAAAQUAAAAUEsFBgAAAAABAAEAUAAAAFUAAAAAAA==',
  'base64',
)
const encryptedZipBytes = Buffer.from(
  'UEsDBAoACQAAAJCa9lxZkeVAHwAAABMAAAAKABwAc2VjcmV0LnR4dFVUCQADgKdgaoCnYGp1eAsAAQT1AQAABBQAAADKzMVpR/RG+YprrxaaXvX+r5F7LTwhz2y70F49PzvxUEsHCFmR5UAfAAAAEwAAAFBLAQIeAwoACQAAAJCa9lxZkeVAHwAAABMAAAAKABgAAAAAAAEAAACkgQAAAABzZWNyZXQudHh0VVQFAAOAp2BqdXgLAAEE9QEAAAQUAAAAUEsFBgAAAAABAAEAUAAAAHMAAAAAAA==',
  'base64',
)

function materialFixture(name: string): Uint8Array {
  const encoded = readFileSync(new URL(`../../../../test/fixtures/product-materials/${name}.b64`, import.meta.url), 'utf8')
  return Buffer.from(encoded.trim(), 'base64')
}

function streamOf(bytes: Uint8Array, chunkSize = 7): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(offset, offset + chunkSize))
      offset += chunkSize
    },
  })
}

function lateDirectoryLegacyOffice(kind: 'doc' | 'xls'): Uint8Array {
  const sectorSize = 512
  const directorySector = 130
  const wordSector = 131
  const free = 0xffffffff
  const end = 0xfffffffe
  const fatSector = 0xfffffffd
  const noStream = 0xffffffff
  const bytes = new Uint8Array((wordSector + 2) * sectorSize)
  const view = new DataView(bytes.buffer)
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
  view.setUint16(0x18, 0x003e, true)
  view.setUint16(0x1a, 0x0003, true)
  view.setUint16(0x1c, 0xfffe, true)
  view.setUint16(0x1e, 9, true)
  view.setUint16(0x20, 6, true)
  view.setUint32(0x2c, 2, true)
  view.setUint32(0x30, directorySector, true)
  view.setUint32(0x38, 1, true)
  view.setUint32(0x3c, end, true)
  view.setUint32(0x44, end, true)
  view.setUint32(0x4c, 0, true)
  view.setUint32(0x50, 1, true)
  for (let index = 2; index < 109; index += 1) view.setUint32(0x4c + index * 4, free, true)
  const fat = new Uint32Array(256).fill(free)
  fat[0] = fatSector
  fat[1] = fatSector
  fat[directorySector] = end
  fat[wordSector] = end
  for (let index = 0; index < 128; index += 1) view.setUint32(sectorSize + index * 4, fat[index]!, true)
  for (let index = 128; index < 256; index += 1) view.setUint32(2 * sectorSize + (index - 128) * 4, fat[index]!, true)
  const directoryOffset = (directorySector + 1) * sectorSize
  writeCfbDirectoryEntry(bytes, directoryOffset, 'Root Entry', 5, noStream, noStream, 1, end, 0)
  writeCfbDirectoryEntry(bytes, directoryOffset + 128, kind === 'doc' ? 'WordDocument' : 'Workbook', 2, noStream, noStream, noStream, wordSector, sectorSize)
  const wordOffset = (wordSector + 1) * sectorSize
  if (kind === 'doc') {
    view.setUint16(wordOffset, 0xa5dc, true)
    view.setUint16(wordOffset + 2, 0x65, true)
    view.setUint32(wordOffset + 0x18, 0x80, true)
    view.setUint32(wordOffset + 0x1c, 0x8a, true)
    bytes.set(encoder.encode('Late DOC\r'), wordOffset + 0x80)
  } else {
    view.setUint16(wordOffset, 0x0809, true)
    view.setUint16(wordOffset + 2, 16, true)
    view.setUint16(wordOffset + 4, 0x0600, true)
    view.setUint16(wordOffset + 6, 0x0005, true)
    view.setUint16(wordOffset + 20, 0x000a, true)
  }
  return bytes
}

function writeCfbDirectoryEntry(
  bytes: Uint8Array, offset: number, name: string, type: number,
  left: number, right: number, child: number, start: number, size: number,
): void {
  const view = new DataView(bytes.buffer, offset, 128)
  for (let index = 0; index < name.length; index += 1) view.setUint16(index * 2, name.charCodeAt(index), true)
  view.setUint16(64, name.length * 2 + 2, true)
  bytes[offset + 66] = type
  bytes[offset + 67] = 1
  view.setUint32(68, left, true)
  view.setUint32(72, right, true)
  view.setUint32(76, child, true)
  view.setUint32(116, start, true)
  view.setUint32(120, size, true)
}

const fixtures = [
  { name: 'manual.pdf', mimeType: 'application/pdf', bytes: materialFixture('manual.pdf') },
  { name: 'photo.png', mimeType: 'image/png', bytes: materialFixture('product.png') },
  { name: 'photo.jpg', mimeType: 'image/jpeg', bytes: materialFixture('product.jpg') },
  { name: 'image.webp', mimeType: 'image/webp', bytes: materialFixture('product.webp') },
  { name: 'clip.mp4', mimeType: 'video/mp4', bytes: Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115, 111, 109]) },
  { name: 'proposal.doc', mimeType: 'application/msword', bytes: materialFixture('legacy-word.doc') },
  { name: 'proposal.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: materialFixture('modern-word.docx') },
  { name: 'pricing.xls', mimeType: 'application/vnd.ms-excel', bytes: materialFixture('legacy-excel.xls') },
  { name: 'pricing.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: materialFixture('modern-excel.xlsx') },
  { name: 'notes.txt', mimeType: 'text/plain', bytes: encoder.encode('A safe UTF-8 text document.\n第二行。') },
  { name: 'contacts.csv', mimeType: 'text/csv', bytes: encoder.encode('name,email\nAda,ada@example.com\n') },
  { name: 'archive.zip', mimeType: 'application/zip', bytes: zipBytes },
  { name: 'movie.mov', mimeType: 'video/quicktime', bytes: Uint8Array.from([0, 0, 0, 20, 102, 116, 121, 112, 113, 116, 32, 32, 0, 0, 0, 0, 113, 116, 32, 32]) },
] as const

describe('inspectObject', () => {
  it.each([
    ['proposal.doc', 'application/msword'],
    ['proposal.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pricing.xls', 'application/vnd.ms-excel'],
    ['pricing.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['photo.png', 'image/png'],
    ['photo.jpeg', 'image/jpeg'],
    ['photo.webp', 'image/webp'],
  ])('accepts the supported declaration %s as %s', (name, mimeType) => {
    expect(isSupportedUploadDeclaration(name, mimeType)).toBe(true)
  })

  it.each([
    ['archive.rar', 'application/vnd.rar'],
    ['slides.ppt', 'application/vnd.ms-powerpoint'],
  ])('friendly-rejects unsupported declaration %s', (name, mimeType) => {
    expect(isSupportedUploadDeclaration(name, mimeType)).toBe(false)
  })

  it.each(fixtures)('detects and hashes $mimeType without trusting the extension', async (fixture) => {
    await expect(inspectObject(streamOf(fixture.bytes), {
      maxBytes: fixture.bytes.byteLength + 1,
      originalName: fixture.name,
      declaredMimeType: fixture.mimeType,
    })).resolves.toMatchObject({
      mimeType: fixture.mimeType,
      size: BigInt(fixture.bytes.length),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
  })

  it.each([
    ['doc', 'late-directory.doc', 'application/msword'],
    ['xls', 'late-directory.xls', 'application/vnd.ms-excel'],
  ] as const)('inspects legacy %s whose CFB directory is beyond the old 64KiB sample', async (kind, name, mimeType) => {
    const bytes = lateDirectoryLegacyOffice(kind)
    expect(bytes.byteLength).toBeGreaterThan(65_536)
    await expect(inspectObject(streamOf(bytes, 8_192), {
      maxBytes: 64 * 1024 * 1024,
      originalName: name,
      declaredMimeType: mimeType,
    })).resolves.toMatchObject({ mimeType, size: BigInt(bytes.byteLength) })
  })

  it('rejects executables and extension or declared-type mismatches', async () => {
    const executable = Uint8Array.from([77, 90, 144, 0, 3, 0, 0, 0])
    await expect(inspectObject(streamOf(executable), {
      maxBytes: 1_024,
      originalName: 'malware.exe',
      declaredMimeType: 'application/octet-stream',
    })).rejects.toMatchObject({ code: 'FILE_TYPE_UNSUPPORTED' })

    await expect(inspectObject(streamOf(fixtures[0].bytes), {
      maxBytes: fixtures[0].bytes.byteLength + 1,
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
    })).rejects.toMatchObject({ code: 'FILE_TYPE_MISMATCH' })
  })

  it('cancels the stream as soon as the configured maximum is exceeded', async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(33))
      },
      cancel() {
        cancelled = true
      },
    })

    await expect(inspectObject(stream, {
      maxBytes: 32,
      originalName: 'too-large.pdf',
      declaredMimeType: 'application/pdf',
    })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' })
    expect(cancelled).toBe(true)
  })

  it('rejects password-protected ZIP archives', async () => {
    await expect(inspectObject(streamOf(encryptedZipBytes), {
      maxBytes: 4_096,
      originalName: 'protected.zip',
      declaredMimeType: 'application/zip',
    })).rejects.toMatchObject({ code: 'FILE_TYPE_UNSUPPORTED' })
  })
})
