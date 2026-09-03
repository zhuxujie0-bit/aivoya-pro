import { createHash } from 'node:crypto'

import { createCanvas } from '@napi-rs/canvas'
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { extractMultimodalAssets } from './multimodal-assets.js'
import {
  DEFAULT_EXTRACTION_LIMITS,
  DocumentExtractionError,
  type ExtractionLimits,
} from './extractor.types.js'

const encoder = new TextEncoder()

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function png(width: number, height: number, color = '#2e6bff'): Uint8Array {
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.fillStyle = color
  context.fillRect(0, 0, width, height)
  return new Uint8Array(canvas.toBuffer('image/png'))
}

function jpeg(width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.fillStyle = '#f5a623'
  context.fillRect(0, 0, width, height)
  return new Uint8Array(canvas.toBuffer('image/jpeg', 0.8))
}

function corruptPng(bytes: Uint8Array): Uint8Array {
  const output = Uint8Array.from(bytes)
  let offset = 8
  while (offset + 12 <= output.byteLength) {
    const length = new DataView(output.buffer).getUint32(offset)
    const type = String.fromCharCode(...output.subarray(offset + 4, offset + 8))
    if (type === 'IDAT' && length > 0) {
      output[offset + 8] = output[offset + 8]! ^ 0xff
      return output
    }
    offset += 12 + length
  }
  throw new Error('PNG IDAT not found')
}

function makePdf(pages: readonly string[]): Uint8Array {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${index + 3} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  ]
  for (let index = 0; index < pages.length; index += 1) {
    const contentId = 3 + pages.length + index
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 180] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
  }
  for (const page of pages) {
    const escaped = page
      .replaceAll('\\', '\\\\')
      .replaceAll('(', '\\(')
      .replaceAll(')', '\\)')
    const content = `BT /F1 12 Tf 20 120 Td (${escaped}) Tj ET`
    objects.push(
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    )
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
  for (const offset of offsets.slice(1))
    pdf += `${offset.toString().padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return encoder.encode(pdf)
}

function makeDocx(imageOne: Uint8Array, imageTwo: Uint8Array): Uint8Array {
  return zipSync({
    '[Content_Types].xml': encoder.encode(
      '<Types><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    'word/document.xml': encoder.encode(
      '<w:document><w:body><w:p><w:r><w:drawing><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></w:drawing></w:r></w:p><w:p><w:r><w:t>caption</w:t></w:r></w:p></w:body></w:document>',
    ),
    'word/_rels/document.xml.rels': encoder.encode(
      '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/first.png"/></Relationships>',
    ),
    'word/media/first.png': imageOne,
    'word/media/second.png': imageTwo,
  })
}

function limits(overrides: Partial<ExtractionLimits> = {}): ExtractionLimits {
  return { ...DEFAULT_EXTRACTION_LIMITS, ...overrides }
}

describe('extractMultimodalAssets', () => {
  it('returns one original raster image with bytes, dimensions, digest, and WHOLE_FILE locator', async () => {
    const bytes = png(32, 20)

    const [asset] = await extractMultimodalAssets(
      'image/png',
      bytes,
      limits(),
      new AbortController().signal,
    )

    expect(asset).toMatchObject({
      mimeType: 'image/png',
      sha256: sha256(bytes),
      locator: { type: 'WHOLE_FILE' },
      width: 32,
      height: 20,
    })
    expect(asset?.bytes).toEqual(bytes)
    expect(asset).not.toHaveProperty('base64')
  })

  it('returns a JPEG source image with its original bytes', async () => {
    const bytes = jpeg(17, 11)

    const [asset] = await extractMultimodalAssets(
      'image/jpeg',
      bytes,
      limits(),
      new AbortController().signal,
    )

    expect(asset?.mimeType).toBe('image/jpeg')
    expect(asset?.bytes).toEqual(bytes)
    expect(asset?.width).toBe(17)
    expect(asset?.height).toBe(11)
  })

  it('renders every PDF page to bounded JPEG candidates while preserving PAGE locators', async () => {
    const assets = await extractMultimodalAssets(
      'application/pdf',
      makePdf(['First page', 'Second page', 'Third page']),
      limits(),
      new AbortController().signal,
    )

    expect(assets).toHaveLength(3)
    expect(assets.map((asset) => asset.locator)).toEqual([
      { type: 'PAGE', pageNumber: 1 },
      { type: 'PAGE', pageNumber: 2 },
      { type: 'PAGE', pageNumber: 3 },
    ])
    expect(assets.every((asset) => asset.mimeType === 'image/jpeg')).toBe(true)
    expect(
      assets.every(
        (asset) =>
          asset.bytes.byteLength > 0 &&
          asset.bytes[0] === 0xff &&
          asset.bytes[1] === 0xd8,
      ),
    ).toBe(true)
    expect(
      assets.every((asset) => asset.width === 240 && asset.height === 180),
    ).toBe(true)
    expect(assets.every((asset) => asset.sha256 === sha256(asset.bytes))).toBe(
      true,
    )
  })

  it('enforces the existing PDF page safety limit instead of silently truncating pages', async () => {
    await expect(
      extractMultimodalAssets(
        'application/pdf',
        makePdf(['one', 'two']),
        limits({ maxPdfPages: 1 }),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_LIMIT_EXCEEDED' })
  })

  it('extracts DOCX media once and binds a related image to its paragraph when possible', async () => {
    const first = png(9, 7, '#4caf50')
    const second = png(13, 5, '#e91e63')
    const assets = await extractMultimodalAssets(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      makeDocx(first, second),
      limits(),
      new AbortController().signal,
    )

    expect(assets).toHaveLength(2)
    expect(assets.map((asset) => asset.bytes)).toEqual([first, second])
    expect(assets.map((asset) => asset.locator)).toEqual([
      {
        type: 'ARCHIVE_ENTRY',
        path: 'word/media/first.png',
        locator: { type: 'PARAGRAPH', paragraphNumber: 1 },
      },
      {
        type: 'ARCHIVE_ENTRY',
        path: 'word/media/second.png',
        locator: { type: 'WHOLE_FILE' },
      },
    ])
    expect(assets.map(({ width, height }) => ({ width, height }))).toEqual([
      { width: 9, height: 7 },
      { width: 13, height: 5 },
    ])
  })

  it('keeps supported DOCX images when the package also contains an unsupported WDP resource', async () => {
    const supported = png(9, 7, '#4caf50')
    const docx = zipSync({
      '[Content_Types].xml': encoder.encode(
        '<Types><Default Extension="png" ContentType="image/png"/><Default Extension="wdp" ContentType="image/vnd.ms-photo"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      'word/document.xml': encoder.encode('<w:document><w:body><w:p><w:r><w:t>Product</w:t></w:r></w:p></w:body></w:document>'),
      'word/media/product.png': supported,
      'word/media/photo.wdp': Uint8Array.of(0x49, 0x49, 0xbc, 0x01),
    })

    const assets = await extractMultimodalAssets(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      docx,
      limits(),
      new AbortController().signal,
    )

    expect(assets).toHaveLength(1)
    expect(assets[0]).toMatchObject({ mimeType: 'image/png', sha256: sha256(supported) })
  })

  it('returns no candidates for an image-free DOCX and leaves PPTX extensible for a later phase', async () => {
    const emptyDocx = zipSync({
      '[Content_Types].xml': encoder.encode(
        '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      'word/document.xml': encoder.encode(
        '<w:document><w:body><w:p><w:r><w:t>No image</w:t></w:r></w:p></w:body></w:document>',
      ),
    })
    const controller = new AbortController()

    await expect(
      extractMultimodalAssets(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        emptyDocx,
        limits(),
        controller.signal,
      ),
    ).resolves.toEqual([])
    await expect(
      extractMultimodalAssets(
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        Uint8Array.of(1),
        limits(),
        controller.signal,
      ),
    ).resolves.toEqual([])
  })

  it('enumerates embedded XLSX images through the shared package media operator', async () => {
    const first = png(11, 6, '#2196f3')
    const second = png(7, 9, '#ff9800')
    const xlsx = zipSync({
      '[Content_Types].xml': encoder.encode(
        '<Types><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
      ),
      'xl/workbook.xml': encoder.encode('<workbook><sheets><sheet name="SOP" sheetId="1"/></sheets></workbook>'),
      'xl/media/image1.png': first,
      'xl/media/image2.png': second,
    })

    const assets = await extractMultimodalAssets(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xlsx,
      limits(),
      new AbortController().signal,
    )

    expect(assets.map((asset) => asset.locator)).toEqual([
      { type: 'ARCHIVE_ENTRY', path: 'xl/media/image1.png', locator: { type: 'WHOLE_FILE' } },
      { type: 'ARCHIVE_ENTRY', path: 'xl/media/image2.png', locator: { type: 'WHOLE_FILE' } },
    ])
    expect(assets.map(({ width, height }) => ({ width, height }))).toEqual([
      { width: 11, height: 6 },
      { width: 7, height: 9 },
    ])
  })

  it('excludes DOCX effect backup layers so they never count as independent assets', async () => {
    const visible = png(9, 7, '#4caf50')
    const docx = zipSync({
      '[Content_Types].xml': encoder.encode(
        '<Types><Default Extension="png" ContentType="image/png"/><Default Extension="wdp" ContentType="image/vnd.ms-photo"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      'word/document.xml': encoder.encode(
        '<w:document><w:body><w:p><w:r><w:drawing><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"><a:extLst><a:ext><a14:imgProps><a14:imgLayer r:embed="rId2"><a14:imgEffect><a14:sharpenSoften/></a14:imgEffect></a14:imgLayer></a14:imgProps></a:ext></a:extLst></a:blip></pic:blipFill></pic:pic></a:graphicData></a:graphic></w:drawing></w:r></w:p></w:body></w:document>',
      ),
      'word/_rels/document.xml.rels': encoder.encode(
        '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/visible.png"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2007/relationships/hdphoto" Target="media/hdphoto1.png"/></Relationships>',
      ),
      'word/media/visible.png': visible,
      // A real package stores this as WDP; using PNG bytes proves exclusion is driven by the
      // imgLayer reference rather than by the unsupported-encoding fallback.
      'word/media/hdphoto1.png': png(9, 7, '#00bcd4'),
    })

    const assets = await extractMultimodalAssets(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      docx,
      limits(),
      new AbortController().signal,
    )

    expect(assets).toHaveLength(1)
    expect(assets[0]).toMatchObject({
      locator: { type: 'ARCHIVE_ENTRY', path: 'word/media/visible.png' },
      sha256: sha256(visible),
    })
  })

  it('rejects corrupt, unknown, and oversized inputs without persisting encoded bytes', async () => {
    await expect(
      extractMultimodalAssets(
        'image/png',
        encoder.encode('not a png'),
        limits(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
    const truncatedPng = Uint8Array.of(
      137,
      80,
      78,
      71,
      13,
      10,
      26,
      10,
      0,
      0,
      0,
      13,
      73,
      72,
      68,
      82,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
      8,
      2,
      0,
      0,
      0,
    )
    await expect(
      extractMultimodalAssets(
        'image/png',
        truncatedPng,
        limits(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
    await expect(
      extractMultimodalAssets(
        'image/png',
        corruptPng(png(2, 2)),
        limits(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
    await expect(
      extractMultimodalAssets(
        'application/octet-stream',
        Uint8Array.of(1),
        limits(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_MIME' })
    await expect(
      extractMultimodalAssets(
        'image/png',
        png(32, 20),
        limits({ maxInputBytes: 8 }),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'INPUT_TOO_LARGE' })
  })

  it('honors cancellation before and during extraction', async () => {
    const alreadyAborted = new AbortController()
    alreadyAborted.abort(new Error('cancelled'))
    await expect(
      extractMultimodalAssets(
        'application/pdf',
        makePdf(['one']),
        limits(),
        alreadyAborted.signal,
      ),
    ).rejects.toThrow('cancelled')

    const controller = new AbortController()
    const promise = extractMultimodalAssets(
      'application/pdf',
      makePdf(['one', 'two', 'three']),
      limits(),
      controller.signal,
    )
    controller.abort(new Error('cancelled'))
    await expect(promise).rejects.toThrow('cancelled')
  })

  it('uses stable extraction errors for malformed office packages', async () => {
    await expect(
      extractMultimodalAssets(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        Uint8Array.of(0x50, 0x4b, 0x03, 0x04),
        limits(),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(DocumentExtractionError)
  })
})
