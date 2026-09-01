import { readFileSync } from 'node:fs'

import { CompoundFile } from '@mdgate/containers'
import { describe, expect, it } from 'vitest'
import { zipSync } from 'fflate'

import { DocumentExtractionError, type ExtractorInput } from './extractor.types.js'
import { DocumentExtractorRegistry } from './extractor-registry.js'

const encoder = new TextEncoder()

function materialFixture(name: string): Uint8Array {
  const encoded = readFileSync(new URL(`../../../../test/fixtures/product-materials/${name}.b64`, import.meta.url), 'utf8')
  return Buffer.from(encoded.trim(), 'base64')
}

function encryptedLegacyDocFixture(): Uint8Array {
  const bytes = Uint8Array.from(materialFixture('legacy-word.doc'))
  const stream = CompoundFile.open(bytes).readStream('WordDocument')
  const prefix = stream.subarray(0, 64)
  const streamOffset = findBytes(bytes, prefix)
  const flags = bytes[streamOffset + 0x0a]! | (bytes[streamOffset + 0x0b]! << 8)
  bytes[streamOffset + 0x0a] = flags | 0x0100
  bytes[streamOffset + 0x0b] = (flags | 0x0100) >>> 8
  return bytes
}

function sparseCoordinateXlsFixture(row: number, column: number): Uint8Array {
  const bytes = Uint8Array.from(materialFixture('legacy-excel.xls'))
  const stream = CompoundFile.open(bytes).readStream('Workbook')
  const streamOffset = findBytes(bytes, stream.subarray(0, 64))
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
  let offset = 0
  while (offset + 8 <= stream.byteLength) {
    const type = view.getUint16(offset, true)
    const length = view.getUint16(offset + 2, true)
    if ([0x00fd, 0x0204, 0x00d6, 0x0203, 0x027e, 0x0201, 0x0205, 0x0006].includes(type)) {
      bytes[streamOffset + offset + 4] = row & 0xff
      bytes[streamOffset + offset + 5] = row >>> 8
      bytes[streamOffset + offset + 6] = column & 0xff
      bytes[streamOffset + offset + 7] = column >>> 8
      return bytes
    }
    offset += 4 + length
  }
  throw new Error('fixture cell record not found')
}

function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  for (let offset = 0; offset <= haystack.byteLength - needle.byteLength; offset += 1) {
    if (needle.every((byte, index) => haystack[offset + index] === byte)) return offset
  }
  throw new Error('fixture stream not found')
}

function streamOf(bytes: Uint8Array, chunkSize = 11): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close()
        return
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize))
      offset += chunkSize
    },
  })
}

function input(verifiedMimeType: string, bytes: Uint8Array): ExtractorInput {
  return { verifiedMimeType, stream: streamOf(bytes) }
}

function uint16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff)
}

function uint32(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff)
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.byteLength
  }
  return result
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

type ZipEntry = Readonly<{
  name: string
  body: string | Uint8Array
  listed?: boolean
  flags?: number
  compressionMethod?: number
  reportedCompressedSize?: number
  reportedUncompressedSize?: number
  externalAttributes?: number
}>

function makeZip(entries: readonly ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let localOffset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const body = typeof entry.body === 'string' ? encoder.encode(entry.body) : entry.body
    const checksum = crc32(body)
    const flags = entry.flags ?? 0
    const compressionMethod = entry.compressionMethod ?? 0
    const compressedSize = entry.reportedCompressedSize ?? body.byteLength
    const uncompressedSize = entry.reportedUncompressedSize ?? body.byteLength
    const local = concat(
      uint32(0x04034b50), uint16(20), uint16(flags), uint16(compressionMethod), uint16(0), uint16(0),
      uint32(checksum), uint32(compressedSize), uint32(uncompressedSize), uint16(name.byteLength), uint16(0),
      name, body,
    )
    localParts.push(local)
    if (entry.listed !== false) {
      centralParts.push(concat(
        uint32(0x02014b50), uint16(0x0314), uint16(20), uint16(flags), uint16(compressionMethod), uint16(0), uint16(0),
        uint32(checksum), uint32(compressedSize), uint32(uncompressedSize), uint16(name.byteLength), uint16(0),
        uint16(0), uint16(0), uint16(0), uint32(entry.externalAttributes ?? 0), uint32(localOffset), name,
      ))
    }
    localOffset += local.byteLength
  }

  const locals = concat(...localParts)
  const central = concat(...centralParts)
  return concat(
    locals,
    central,
    uint32(0x06054b50), uint16(0), uint16(0), uint16(centralParts.length), uint16(centralParts.length),
    uint32(central.byteLength), uint32(locals.byteLength), uint16(0),
  )
}

function findSignature(bytes: Uint8Array, signature: readonly number[]): number {
  for (let offset = 0; offset <= bytes.byteLength - signature.length; offset += 1) {
    if (signature.every((byte, index) => bytes[offset + index] === byte)) return offset
  }
  throw new Error('ZIP signature not found')
}

function setUint32LittleEndian(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset + offset, 4).setUint32(0, value, true)
}

function makePdf(pages: readonly string[]): Uint8Array {
  const objects: string[] = []
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(`<< /Type /Pages /Kids [${pages.map((_, index) => `${index + 3} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  for (let index = 0; index < pages.length; index += 1) {
    const contentId = 3 + pages.length + index
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${contentId} 0 R >>`)
  }
  for (const page of pages) {
    const escaped = page.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')
    const content = `BT /F1 12 Tf 40 250 Td (${escaped}) Tj ET`
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  let pdf = '%PDF-1.7\n'
  const offsets = [0]
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets.slice(1)) pdf += `${offset.toString().padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return encoder.encode(pdf)
}

function makeDocx(): Uint8Array {
  return makeZip([
    { name: '[Content_Types].xml', body: '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: 'word/document.xml', body: '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t> First   paragraph </w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Part</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>42</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>' },
  ])
}

function makeCompressedDocx(text: string): Uint8Array {
  return zipSync({
    '[Content_Types].xml': encoder.encode('<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    'word/document.xml': encoder.encode(`<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`),
  }, { level: 9 })
}

function makeManyAtomMp4(atomCount: number): Uint8Array {
  const ftyp = concat(Uint8Array.of(0, 0, 0, 24), encoder.encode('ftypisom'), uint32(0), encoder.encode('isomiso2'))
  const atom = concat(Uint8Array.of(0, 0, 0, 8), encoder.encode('free'))
  const result = new Uint8Array(ftyp.byteLength + atom.byteLength * atomCount)
  result.set(ftyp)
  for (let index = 0, offset = ftyp.byteLength; index < atomCount; index += 1, offset += atom.byteLength) result.set(atom, offset)
  return result
}

function makePptx(): Uint8Array {
  return makeZip([
    { name: '[Content_Types].xml', body: '<Types><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>' },
    { name: 'ppt/presentation.xml', body: '<p:presentation xmlns:p="p"/>' },
    { name: 'ppt/slides/slide2.xml', body: '<p:sld xmlns:p="p" xmlns:a="a"><a:t>Second slide</a:t></p:sld>' },
    { name: 'ppt/slides/slide1.xml', body: '<p:sld xmlns:p="p" xmlns:a="a"><a:t>First</a:t><a:t>slide</a:t></p:sld>' },
  ])
}

function makeXlsx(): Uint8Array {
  return makeZip([
    { name: '[Content_Types].xml', body: '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>' },
    { name: 'xl/workbook.xml', body: '<workbook xmlns:r="r"><sheets><sheet name="Products" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', body: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', body: '<sst><si><t>Name</t></si><si><t>Gear</t></si></sst>' },
    { name: 'xl/worksheets/sheet1.xml', body: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>' },
  ])
}

function makeMp4(durationMs: number, brand = 'isom'): Uint8Array {
  const ftyp = concat(uint32(24).reverse(), encoder.encode(`ftyp${brand}`), uint32(0), encoder.encode(`${brand}iso2`))
  const mvhdBody = new Uint8Array(24)
  const view = new DataView(mvhdBody.buffer)
  view.setUint32(12, 1_000)
  view.setUint32(16, durationMs)
  const mvhd = concat(Uint8Array.of(0, 0, 0, 32), encoder.encode('mvhd'), mvhdBody)
  return concat(ftyp, Uint8Array.of(0, 0, 0, 40), encoder.encode('moov'), mvhd)
}

describe('DocumentExtractorRegistry', () => {
  it('uses verified MIME rather than a filename and emits normalized text locators', async () => {
    const registry = new DocumentExtractorRegistry()
    const result = await registry.extract(input('text/plain', encoder.encode('  Alpha   beta \r\n\r\n Gamma\tvalue  ')), new AbortController().signal)

    expect(result).toEqual({
      mimeType: 'text/plain',
      segments: [
        { id: 'segment-000001', text: 'Alpha beta', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } },
        { id: 'segment-000002', text: 'Gamma value', locator: { type: 'TEXT', lineStart: 3, lineEnd: 3 } },
      ],
    })
  })

  it('extracts CSV rows with typed, stable row locators', async () => {
    const registry = new DocumentExtractorRegistry()
    const result = await registry.extract(input('text/csv', encoder.encode('name,description\nGear,"Fine, precise"\n')), new AbortController().signal)

    expect(result.segments).toEqual([
      { id: 'segment-000001', text: 'name | description', locator: { type: 'ROW', rowNumber: 1 } },
      { id: 'segment-000002', text: 'Gear | Fine, precise', locator: { type: 'ROW', rowNumber: 2 } },
    ])
  })

  it('extracts PDF text in deterministic page order', async () => {
    const registry = new DocumentExtractorRegistry()
    const result = await registry.extract(input('application/pdf', makePdf(['First page', 'Second page'])), new AbortController().signal)

    expect(result.segments.map(({ text, locator }) => ({ text, locator }))).toEqual([
      { text: 'First page', locator: { type: 'PAGE', pageNumber: 1 } },
      { text: 'Second page', locator: { type: 'PAGE', pageNumber: 2 } },
    ])
  })

  it('rejects a PDF whose page count exceeds the parser work limit', async () => {
    const registry = new DocumentExtractorRegistry({ maxPdfPages: 2 })

    await expect(registry.extract(input('application/pdf', makePdf(['One', 'Two', 'Three'])), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'DOCUMENT_LIMIT_EXCEEDED' }))
  })

  it('extracts DOCX paragraphs and tables without duplicating table paragraphs', async () => {
    const registry = new DocumentExtractorRegistry()
    const result = await registry.extract(input('application/vnd.openxmlformats-officedocument.wordprocessingml.document', makeDocx()), new AbortController().signal)

    expect(result.segments.map(({ text, locator }) => ({ text, locator }))).toEqual([
      { text: 'First paragraph', locator: { type: 'PARAGRAPH', paragraphNumber: 1 } },
      { text: 'Part | 42', locator: { type: 'TABLE', tableNumber: 1 } },
      { text: 'Second paragraph', locator: { type: 'PARAGRAPH', paragraphNumber: 2 } },
    ])
  })

  it('extracts a real legacy DOC as paragraphs and tables without UTF-8 coercion', async () => {
    const result = await new DocumentExtractorRegistry().extract(
      input('application/msword', materialFixture('legacy-word.doc')),
      new AbortController().signal,
    )

    expect(result.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('Plain paragraph'), locator: expect.objectContaining({ type: 'PARAGRAPH' }) }),
      expect.objectContaining({ text: expect.stringContaining('Wide head'), locator: expect.objectContaining({ type: 'TABLE' }) }),
    ]))
  })

  it('fails closed for encrypted, corrupt, or legacy-Office MIME-spoofed inputs', async () => {
    const registry = new DocumentExtractorRegistry()
    await expect(registry.extract(input('application/msword', encryptedLegacyDocFixture()), new AbortController().signal))
      .rejects.toMatchObject({ code: 'DOCUMENT_ENCRYPTED' })
    await expect(registry.extract(input('application/vnd.ms-excel', materialFixture('legacy-word.doc')), new AbortController().signal))
      .rejects.toMatchObject({ code: 'MIME_MISMATCH' })
    await expect(registry.extract(input('application/vnd.ms-excel', materialFixture('legacy-excel.xls').subarray(0, 600)), new AbortController().signal))
      .rejects.toMatchObject({ code: expect.stringMatching(/^(?:MIME_MISMATCH|INVALID_DOCUMENT)$/u) })
  })

  it('sorts PPTX slides numerically and emits slide locators', async () => {
    const registry = new DocumentExtractorRegistry()
    const result = await registry.extract(input('application/vnd.openxmlformats-officedocument.presentationml.presentation', makePptx()), new AbortController().signal)

    expect(result.segments.map(({ text, locator }) => ({ text, locator }))).toEqual([
      { text: 'First slide', locator: { type: 'SLIDE', slideNumber: 1 } },
      { text: 'Second slide', locator: { type: 'SLIDE', slideNumber: 2 } },
    ])
  })

  it('extracts XLSX shared strings and values with cell locators', async () => {
    const registry = new DocumentExtractorRegistry()
    const result = await registry.extract(input('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', makeXlsx()), new AbortController().signal)

    expect(result.segments.map(({ text, locator }) => ({ text, locator }))).toEqual([
      { text: 'Name', locator: { type: 'CELL', sheetName: 'Products', cell: 'A1' } },
      { text: '42', locator: { type: 'CELL', sheetName: 'Products', cell: 'B1' } },
      { text: 'Gear', locator: { type: 'CELL', sheetName: 'Products', cell: 'A2' } },
    ])
  })

  it('extracts a real legacy BIFF8 XLS with sheet and cell locators', async () => {
    const result = await new DocumentExtractorRegistry().extract(
      input('application/vnd.ms-excel', materialFixture('legacy-excel.xls')),
      new AbortController().signal,
    )

    expect(result.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'BANCO X S/A', locator: { type: 'CELL', sheetName: 'Types', cell: 'A2' } }),
      expect.objectContaining({ text: '267.85', locator: { type: 'CELL', sheetName: 'Renda Fixa', cell: 'B2' } }),
    ]))
  })

  it('rejects a tiny BIFF8 file whose row 49,999 and column 255 imply an excessive dense grid', async () => {
    await expect(new DocumentExtractorRegistry().extract(
      input('application/vnd.ms-excel', sparseCoordinateXlsFixture(49_999, 255)),
      new AbortController().signal,
    )).rejects.toMatchObject({ code: 'DOCUMENT_LIMIT_EXCEEDED' })
  })

  it('accepts a normal sparse BIFF8 sheet whose bounded dense area stays conservative', async () => {
    const result = await new DocumentExtractorRegistry().extract(
      input('application/vnd.ms-excel', sparseCoordinateXlsFixture(999, 3)),
      new AbortController().signal,
    )
    expect(result.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'Emitente', locator: { type: 'CELL', sheetName: 'Types', cell: 'D1000' } }),
    ]))
  })

  it.each([
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'modern-word.docx', 'Plain paragraph', { type: 'PARAGRAPH' }],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'modern-excel.xlsx', 'BANCO X S/A', { type: 'CELL', sheetName: 'Types', cell: 'A2' }],
    ['application/pdf', 'manual.pdf', 'Plain paragraph', { type: 'PAGE', pageNumber: 1 }],
  ] as const)('extracts the real %s fixture with stable evidence', async (mimeType, name, text, locator) => {
    const result = await new DocumentExtractorRegistry().extract(
      input(mimeType, materialFixture(name)),
      new AbortController().signal,
    )
    expect(result.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining(text), locator: expect.objectContaining(locator) }),
    ]))
  })

  it('preserves real raster bytes for visual interpretation while videos remain metadata-only', async () => {
    const registry = new DocumentExtractorRegistry()
    const pngBytes = materialFixture('product.png')
    const png = await registry.extract(input('image/png', pngBytes), new AbortController().signal)
    const mp4 = await registry.extract(input('video/mp4', makeMp4(2_500)), new AbortController().signal)

    expect(png.visuals).toEqual([expect.objectContaining({
      id: 'visual-000001', mimeType: 'image/png',
      locator: { type: 'VISUAL', visualNumber: 1 },
    })])
    expect(png.visuals?.[0]?.bytes).toEqual(Uint8Array.from(pngBytes))
    expect(mp4.segments).toEqual([{
      id: 'segment-000001',
      text: 'Video metadata: format MP4; duration 2500 ms',
      locator: { type: 'METADATA', mediaType: 'VIDEO' },
    }])
    expect(mp4.visuals).toBeUndefined()
  })

  it('supports the remaining allowlisted JPEG, WebP, and MOV metadata signatures', async () => {
    const registry = new DocumentExtractorRegistry()
    const jpegBytes = materialFixture('product.jpg')
    const webpBytes = materialFixture('product.webp')
    const jpeg = await registry.extract(input('image/jpeg', jpegBytes), new AbortController().signal)
    const webp = await registry.extract(input('image/webp', webpBytes), new AbortController().signal)
    const mov = await registry.extract(input('video/quicktime', makeMp4(1_250, 'qt  ')), new AbortController().signal)

    expect(jpeg.segments[0]?.text).toBe('Image metadata: format JPEG; width 96 px; height 96 px')
    expect(webp.segments[0]?.text).toBe('Image metadata: format WebP; width 96 px; height 96 px')
    expect(jpeg.visuals?.[0]).toMatchObject({ mimeType: 'image/jpeg', locator: { type: 'VISUAL', visualNumber: 1 } })
    expect(webp.visuals?.[0]).toMatchObject({ mimeType: 'image/webp', locator: { type: 'VISUAL', visualNumber: 1 } })
    expect(mov.segments[0]?.text).toBe('Video metadata: format MOV; duration 1250 ms')
  })

  it.each([
    ['PNG without IDAT/IEND', 'image/png', () => materialFixture('product.png').subarray(0, 33)],
    ['PNG with a bad IHDR CRC', 'image/png', () => {
      const bytes = Uint8Array.from(materialFixture('product.png'))
      bytes[32] = bytes[32]! ^ 0xff
      return bytes
    }],
    ['JPEG without EOI', 'image/jpeg', () => materialFixture('product.jpg').subarray(0, -2)],
    ['WebP shorter than its RIFF declaration', 'image/webp', () => materialFixture('product.webp').subarray(0, -1)],
  ] as const)('rejects corrupt raster structure: %s', async (_case, mimeType, fixture) => {
    await expect(new DocumentExtractorRegistry().extract(
      input(mimeType, fixture()), new AbortController().signal,
    )).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
  })

  it('dispatches supported ZIP members by detected content and preserves member paths around direct locators', async () => {
    const registry = new DocumentExtractorRegistry()
    const image = materialFixture('product.png')
    const archive = makeZip([
      { name: 'z-last.pdf', body: makePdf(['Archived PDF']) },
      { name: 'c-sheet.bin', body: makeXlsx() },
      { name: 'b-image.bin', body: image },
      { name: 'a-document.bin', body: makeDocx() },
      { name: 'ignored.txt', body: 'Text is not a processable ZIP product member' },
    ])
    const result = await registry.extract(input('application/zip', archive), new AbortController().signal)

    expect(result.segments.map(({ text, locator }) => ({ text, locator }))).toEqual([
      { text: 'First paragraph', locator: { type: 'ARCHIVE_ENTRY', path: 'a-document.bin', locator: { type: 'PARAGRAPH', paragraphNumber: 1 } } },
      { text: 'Part | 42', locator: { type: 'ARCHIVE_ENTRY', path: 'a-document.bin', locator: { type: 'TABLE', tableNumber: 1 } } },
      { text: 'Second paragraph', locator: { type: 'ARCHIVE_ENTRY', path: 'a-document.bin', locator: { type: 'PARAGRAPH', paragraphNumber: 2 } } },
      { text: 'Image metadata: format PNG; width 96 px; height 96 px', locator: { type: 'ARCHIVE_ENTRY', path: 'b-image.bin', locator: { type: 'METADATA', mediaType: 'IMAGE' } } },
      { text: 'Name', locator: { type: 'ARCHIVE_ENTRY', path: 'c-sheet.bin', locator: { type: 'CELL', sheetName: 'Products', cell: 'A1' } } },
      { text: '42', locator: { type: 'ARCHIVE_ENTRY', path: 'c-sheet.bin', locator: { type: 'CELL', sheetName: 'Products', cell: 'B1' } } },
      { text: 'Gear', locator: { type: 'ARCHIVE_ENTRY', path: 'c-sheet.bin', locator: { type: 'CELL', sheetName: 'Products', cell: 'A2' } } },
      { text: 'Archived PDF', locator: { type: 'ARCHIVE_ENTRY', path: 'z-last.pdf', locator: { type: 'PAGE', pageNumber: 1 } } },
    ])
    expect(result.visuals).toEqual([{
      id: 'visual-000001',
      mimeType: 'image/png',
      bytes: Uint8Array.from(image),
      locator: { type: 'ARCHIVE_ENTRY', path: 'b-image.bin', locator: { type: 'VISUAL', visualNumber: 1 } },
    }])
  })

  it('content-detects legacy DOC and XLS members before reusing their direct parsers', async () => {
    const archive = makeZip([
      { name: 'legacy-document.bin', body: materialFixture('legacy-word.doc') },
      { name: 'legacy-sheet.bin', body: materialFixture('legacy-excel.xls') },
    ])

    const result = await new DocumentExtractorRegistry()
      .extract(input('application/zip', archive), new AbortController().signal)

    expect(result.segments).toEqual(expect.arrayContaining([
      expect.objectContaining({
        text: expect.stringContaining('Plain paragraph'),
        locator: expect.objectContaining({
          type: 'ARCHIVE_ENTRY', path: 'legacy-document.bin',
          locator: expect.objectContaining({ type: 'PARAGRAPH' }),
        }),
      }),
      expect.objectContaining({
        text: 'BANCO X S/A',
        locator: {
          type: 'ARCHIVE_ENTRY', path: 'legacy-sheet.bin',
          locator: { type: 'CELL', sheetName: 'Types', cell: 'A2' },
        },
      }),
    ]))
  })

  it('rejects an ordinary nested ZIP instead of recursively dispatching it', async () => {
    const archive = makeZip([{ name: 'nested.zip', body: makeZip([{ name: 'manual.pdf', body: makePdf(['hidden']) }]) }])

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_NESTING_LIMIT' }))
  })

  it('throws an explicit error when an archive contains no processable product members', async () => {
    const archive = makeZip([
      { name: 'directory/', body: '' },
      { name: 'notes.txt', body: 'unsupported text member' },
      { name: 'slides.pptx', body: makePptx() },
    ])

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_NO_PROCESSABLE_ENTRIES' }))
  })

  it.each([
    ['ARCHIVE_PATH_TRAVERSAL', makeZip([{ name: '../escape.txt', body: 'no' }])],
    ['ARCHIVE_ENCRYPTED', makeZip([{ name: 'secret.txt', body: 'no', flags: 1 }])],
    ['ARCHIVE_SYMLINK', makeZip([{ name: 'link', body: 'target', externalAttributes: 0xa1ff0000 }])],
    ['ARCHIVE_COMPRESSION_RATIO', makeZip([{ name: 'bomb.txt', body: 'x', reportedCompressedSize: 1, reportedUncompressedSize: 10_000 }])],
  ] as const)('rejects unsafe ZIP input with %s', async (code, archive) => {
    const registry = new DocumentExtractorRegistry({ maxCompressionRatio: 20 })

    await expect(registry.extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code }))
  })

  it.each([
    '',
    '/absolute.pdf',
    './dot.pdf',
    'folder/./dot.pdf',
    'folder/../escape.pdf',
    'folder//repeated.pdf',
    'C:/windows.pdf',
    'C:\\windows.pdf',
    'control\u0001.pdf',
  ])('rejects the non-canonical ZIP member path %j', async (name) => {
    const archive = makeZip([{ name, body: makePdf(['unsafe']) }])

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_PATH_TRAVERSAL' }))
  })

  it('rejects duplicate member names and methods other than store or deflate', async () => {
    const duplicate = makeZip([
      { name: 'same.pdf', body: makePdf(['first']) },
      { name: 'same.pdf', body: makePdf(['second']) },
    ])
    const unsupportedMethod = makeZip([{ name: 'manual.pdf', body: makePdf(['value']), compressionMethod: 12 }])

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', duplicate), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_INVALID' }))
    await expect(new DocumentExtractorRegistry().extract(input('application/zip', unsupportedMethod), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_INVALID' }))
  })

  it('rejects local/central header mismatches and CRC mismatches', async () => {
    const headerMismatch = makeZip([{ name: 'manual.pdf', body: makePdf(['value']) }])
    headerMismatch[30] = 'x'.charCodeAt(0)
    const crcMismatch = makeZip([{ name: 'manual.pdf', body: makePdf(['value']) }])
    crcMismatch[30 + encoder.encode('manual.pdf').byteLength] ^= 1

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', headerMismatch), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_INVALID' }))
    await expect(new DocumentExtractorRegistry().extract(input('application/zip', crcMismatch), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_INVALID' }))
  })

  it('rejects local ZIP entries omitted from the central directory', async () => {
    const archive = makeZip([
      { name: '../hidden.txt', body: 'hidden', listed: false },
      { name: 'safe.txt', body: 'safe' },
    ])

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_INVALID' }))
  })

  it('shares decompression limits with OOXML packages contained in an archive', async () => {
    const first = makeCompressedDocx('a'.repeat(1_000))
    const second = makeCompressedDocx('b'.repeat(1_000))
    const archive = makeZip([
      { name: 'first.docx', body: first },
      { name: 'second.docx', body: second },
    ])

    await expect(new DocumentExtractorRegistry({ maxArchiveUncompressedBytes: 2_500 })
      .extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_SIZE_LIMIT' }))
  })

  it('stops parsing archive entries when the total output budget is full', async () => {
    const archive = makeZip([
      { name: 'a.pdf', body: makePdf(['12345']) },
      { name: 'z.pdf', body: '%PDF-not-a-valid-document' },
    ])

    const result = await new DocumentExtractorRegistry({ maxTotalCharacters: 5 })
      .extract(input('application/zip', archive), new AbortController().signal)

    expect(result.segments.map((segment) => segment.text)).toEqual(['12345'])
  })

  it('rejects encryption indicated only by a local header', async () => {
    const archive = makeZip([{ name: 'secret.txt', body: 'hidden' }])
    archive[6] = archive[6]! | 1

    await expect(new DocumentExtractorRegistry().extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_ENCRYPTED' }))
  })

  it('caps actual decompressed output even when ZIP metadata understates it', async () => {
    const archive = zipSync({ 'bomb.txt': encoder.encode('x'.repeat(10_000)) }, { level: 9 })
    const centralOffset = findSignature(archive, [0x50, 0x4b, 0x01, 0x02])
    setUint32LittleEndian(archive, 22, 1)
    setUint32LittleEndian(archive, centralOffset + 24, 1)

    await expect(new DocumentExtractorRegistry({ maxArchiveUncompressedBytes: 100 }).extract(input('application/zip', archive), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_SIZE_LIMIT' }))
  })

  it('rejects excessive archive entries, size, and nesting before traversal', async () => {
    const entries = makeZip([{ name: 'a.txt', body: 'a' }, { name: 'b.txt', body: 'b' }])
    const oversized = makeZip([{ name: 'large.txt', body: '12345' }])
    const tooDeep = makeZip([{ name: 'nested.zip', body: makeZip([{ name: 'again.zip', body: makeZip([{ name: 'value.txt', body: 'x' }]) }]) }])

    await expect(new DocumentExtractorRegistry({ maxArchiveEntries: 1 }).extract(input('application/zip', entries), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_ENTRY_LIMIT' }))
    await expect(new DocumentExtractorRegistry({ maxArchiveUncompressedBytes: 4 }).extract(input('application/zip', oversized), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_SIZE_LIMIT' }))
    await expect(new DocumentExtractorRegistry({ maxArchiveDepth: 1 }).extract(input('application/zip', tooDeep), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'ARCHIVE_NESTING_LIMIT' }))
  })

  it('rejects unsupported or signature-mismatched verified MIME values', async () => {
    const registry = new DocumentExtractorRegistry()

    await expect(registry.extract(input('text/html', encoder.encode('<html>unsafe</html>')), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'UNSUPPORTED_MIME' }))
    await expect(registry.extract(input('image/png', encoder.encode('plain text with a fake .png name')), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'MIME_MISMATCH' }))
    await expect(registry.extract(input('application/zip', makeDocx()), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'MIME_MISMATCH' }))
  })

  it('bounds input, each segment, and total normalized output', async () => {
    const bounded = new DocumentExtractorRegistry({ maxInputBytes: 8, maxSegmentCharacters: 4, maxTotalCharacters: 6 })

    await expect(bounded.extract(input('text/plain', encoder.encode('123456789')), new AbortController().signal))
      .rejects.toEqual(expect.objectContaining({ code: 'INPUT_TOO_LARGE' }))

    const result = await new DocumentExtractorRegistry({ maxInputBytes: 100, maxSegmentCharacters: 4, maxTotalCharacters: 6 })
      .extract(input('text/plain', encoder.encode('abcdef\n\nghijkl')), new AbortController().signal)
    expect(result.segments.map((segment) => segment.text)).toEqual(['abcd', 'gh'])
  })

  it('honors abort before and during bounded stream reading', async () => {
    const registry = new DocumentExtractorRegistry()
    const alreadyAborted = new AbortController()
    alreadyAborted.abort()
    await expect(registry.extract(input('text/plain', encoder.encode('ignored')), alreadyAborted.signal))
      .rejects.toMatchObject({ name: 'AbortError' })

    const controller = new AbortController()
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(streamController) {
        streamController.enqueue(encoder.encode('first'))
        controller.abort()
      },
      cancel() {
        cancelled = true
      },
    })
    await expect(registry.extract({ verifiedMimeType: 'text/plain', stream }, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(cancelled).toBe(true)
  })

  it.each([
    ['MP4 atom scanning', 'video/mp4', makeManyAtomMp4(100_000), {}],
    ['CSV parsing', 'text/csv', encoder.encode(`name,description\nitem,"${'x'.repeat(500_000)}"`), {}],
    ['ZIP inflation', 'application/zip', makeZip([{ name: 'large.txt', body: new Uint8Array(250_000).fill(65) }]), { maxInputBytes: 300_000, maxArchiveUncompressedBytes: 300_000 }],
  ] as const)('honors abort during %s', async (_name, mimeType, bytes, limits) => {
    const controller = new AbortController()
    const promise = new DocumentExtractorRegistry(limits).extract(input(mimeType, bytes), controller.signal)
    setTimeout(() => controller.abort(), 0)

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('classifies invalid XML numeric entities as an invalid document', async () => {
    const malformed = makeCompressedDocx('&#9999999999;')

    await expect(new DocumentExtractorRegistry().extract(input(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      malformed,
    ), new AbortController().signal)).rejects.toEqual(expect.objectContaining({ code: 'INVALID_DOCUMENT' }))
  })

  it('uses stable typed extraction errors without exposing document contents', () => {
    const error = new DocumentExtractionError('INVALID_DOCUMENT')
    expect(error.message).toBe('INVALID_DOCUMENT')
    expect(error.name).toBe('DocumentExtractionError')
  })
})
