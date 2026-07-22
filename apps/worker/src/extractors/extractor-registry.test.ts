import { describe, expect, it } from 'vitest'
import { zipSync } from 'fflate'

import { DocumentExtractionError, type ExtractorInput } from './extractor.types.js'
import { DocumentExtractorRegistry } from './extractor-registry.js'

const encoder = new TextEncoder()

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
    const compressedSize = entry.reportedCompressedSize ?? body.byteLength
    const uncompressedSize = entry.reportedUncompressedSize ?? body.byteLength
    const local = concat(
      uint32(0x04034b50), uint16(20), uint16(flags), uint16(0), uint16(0), uint16(0),
      uint32(checksum), uint32(compressedSize), uint32(uncompressedSize), uint16(name.byteLength), uint16(0),
      name, body,
    )
    localParts.push(local)
    if (entry.listed !== false) {
      centralParts.push(concat(
        uint32(0x02014b50), uint16(0x0314), uint16(20), uint16(flags), uint16(0), uint16(0), uint16(0),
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

function makePng(width: number, height: number): Uint8Array {
  return concat(
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    uint32(0x0d000000), encoder.encode('IHDR'),
    Uint8Array.of(
      (width >>> 24) & 0xff, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
      (height >>> 24) & 0xff, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
      8, 2, 0, 0, 0,
    ),
    uint32(0),
  )
}

function makeJpeg(width: number, height: number): Uint8Array {
  return Uint8Array.of(
    0xff, 0xd8,
    0xff, 0xc0, 0, 17, 8,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0,
    0xff, 0xd9,
  )
}

function makeWebp(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30)
  bytes.set(encoder.encode('RIFF'), 0)
  bytes.set(encoder.encode('WEBPVP8X'), 8)
  bytes.set(uint32(10), 16)
  const widthMinusOne = width - 1
  const heightMinusOne = height - 1
  bytes.set(Uint8Array.of(widthMinusOne & 0xff, (widthMinusOne >>> 8) & 0xff, (widthMinusOne >>> 16) & 0xff), 24)
  bytes.set(Uint8Array.of(heightMinusOne & 0xff, (heightMinusOne >>> 8) & 0xff, (heightMinusOne >>> 16) & 0xff), 27)
  return bytes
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

  it('returns signature-derived image and video metadata only', async () => {
    const registry = new DocumentExtractorRegistry()
    const png = await registry.extract(input('image/png', makePng(640, 480)), new AbortController().signal)
    const mp4 = await registry.extract(input('video/mp4', makeMp4(2_500)), new AbortController().signal)

    expect(png.segments).toEqual([{
      id: 'segment-000001',
      text: 'Image metadata: format PNG; width 640 px; height 480 px',
      locator: { type: 'METADATA', mediaType: 'IMAGE' },
    }])
    expect(mp4.segments).toEqual([{
      id: 'segment-000001',
      text: 'Video metadata: format MP4; duration 2500 ms',
      locator: { type: 'METADATA', mediaType: 'VIDEO' },
    }])
  })

  it('supports the remaining allowlisted JPEG, WebP, and MOV metadata signatures', async () => {
    const registry = new DocumentExtractorRegistry()
    const jpeg = await registry.extract(input('image/jpeg', makeJpeg(320, 200)), new AbortController().signal)
    const webp = await registry.extract(input('image/webp', makeWebp(128, 96)), new AbortController().signal)
    const mov = await registry.extract(input('video/quicktime', makeMp4(1_250, 'qt  ')), new AbortController().signal)

    expect(jpeg.segments[0]?.text).toBe('Image metadata: format JPEG; width 320 px; height 200 px')
    expect(webp.segments[0]?.text).toBe('Image metadata: format WebP; width 128 px; height 96 px')
    expect(mov.segments[0]?.text).toBe('Video metadata: format MOV; duration 1250 ms')
  })

  it('recursively extracts supported ZIP entries by detected content, not entry extension', async () => {
    const registry = new DocumentExtractorRegistry()
    const nested = makeZip([{ name: 'misleading.bin', body: 'Nested content' }])
    const archive = makeZip([
      { name: 'z-last.pdf', body: makePdf(['Archived PDF']) },
      { name: 'a-first.bin', body: 'Archive text' },
      { name: 'nested.zip', body: nested },
    ])
    const result = await registry.extract(input('application/zip', archive), new AbortController().signal)

    expect(result.segments.map(({ text, locator }) => ({ text, locator }))).toEqual([
      { text: 'Archive text', locator: { type: 'ARCHIVE_ENTRY', path: 'a-first.bin', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } } },
      { text: 'Nested content', locator: { type: 'ARCHIVE_ENTRY', path: 'nested.zip/misleading.bin', locator: { type: 'TEXT', lineStart: 1, lineEnd: 1 } } },
      { text: 'Archived PDF', locator: { type: 'ARCHIVE_ENTRY', path: 'z-last.pdf', locator: { type: 'PAGE', pageNumber: 1 } } },
    ])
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
      { name: 'a.txt', body: '12345' },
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
