import { deflateRawSync, crc32 } from 'node:zlib'

/**
 * 最小 XLSX 写入器。
 *
 * 为什么不引依赖：xlsx / exceljs 都是几 MB 的包，而我们只需要"一张表、纯文本单元格"。
 * xlsx 本质就是一个 zip，里面几个固定的 XML 文件——Node 内置的 zlib 就够了。
 *
 * 相比 CSV 的实际好处（用户要的就是这些）：
 *   - 中文不再依赖 BOM 猜编码，Excel 双击必定正确
 *   - 以 0 开头的电话号（如 0621…）不会被当成数字吃掉前导零
 *   - 长数字串不会被转成科学计数法
 * 所有单元格都写成 inlineStr（内联字符串），从根上避免 Excel 的类型猜测。
 */

export interface SheetData {
  readonly sheetName: string
  readonly header: readonly string[]
  readonly rows: readonly (readonly string[])[]
}

export function buildXlsx(sheet: SheetData): Buffer {
  const files: Array<[string, string]> = [
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', ROOT_RELS],
    ['xl/workbook.xml', workbookXml(sheet.sheetName)],
    ['xl/_rels/workbook.xml.rels', WORKBOOK_RELS],
    ['xl/worksheets/sheet1.xml', sheetXml([sheet.header, ...sheet.rows])],
  ]
  return zip(files.map(([name, text]) => [name, Buffer.from(text, 'utf8')]))
}

// XML 里必须转义的五个字符；另外剥掉 XML 1.0 不允许的控制字符，
// 否则 Excel 会直接判定文件损坏（采集来的页面文本里出现过  之类）。
function escapeXml(value: string): string {
  return value
    // eslint-disable-next-line no-control-regex -- 这里的目的就是剥掉 XML 1.0 不允许的控制字符
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/gu, '')
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;')
}

function columnName(index: number): string {
  let name = ''
  let value = index
  do {
    name = String.fromCharCode(65 + (value % 26)) + name
    value = Math.floor(value / 26) - 1
  } while (value >= 0)
  return name
}

function sheetXml(rows: readonly (readonly string[])[]): string {
  const body = rows.map((cells, rowIndex) => {
    const row = rowIndex + 1
    const cellXml = cells.map((cell, cellIndex) => (
      `<c r="${columnName(cellIndex)}${row}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`
    )).join('')
    return `<row r="${row}">${cellXml}</row>`
  }).join('')
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetData>${body}</sheetData></worksheet>`
}

function workbookXml(sheetName: string): string {
  // Excel 的工作表名限制：最长 31 字符，且不能含 : \ / ? * [ ]
  const safe = escapeXml(sheetName.replace(/[:\\/?*[\]]/gu, ' ').slice(0, 31)) || 'Sheet1'
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<sheets><sheet name="${safe}" sheetId="1" r:id="rId1"/></sheets></workbook>`
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + '<Override PartName="/xl/workbook.xml"'
  + ' ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  + '<Override PartName="/xl/worksheets/sheet1.xml"'
  + ' ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
  + '</Types>'

const ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1"'
  + ' Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"'
  + ' Target="xl/workbook.xml"/></Relationships>'

const WORKBOOK_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1"'
  + ' Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"'
  + ' Target="worksheets/sheet1.xml"/></Relationships>'

/** 最小 zip（deflate 压缩，无加密无注释）。xlsx 就是这么一个包。 */
function zip(entries: readonly (readonly [string, Buffer])[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, content] of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const compressed = deflateRawSync(content)
    const checksum = crc32(content)

    const local = Buffer.alloc(30 + nameBytes.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)          // version needed
    local.writeUInt16LE(0x0800, 6)      // flags: UTF-8 文件名
    local.writeUInt16LE(8, 8)           // method: deflate
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    nameBytes.copy(local, 30)
    locals.push(local, compressed)

    const central = Buffer.alloc(46 + nameBytes.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)        // version made by
    central.writeUInt16LE(20, 6)        // version needed
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBytes.copy(central, 46)
    centrals.push(central)

    offset += local.length + compressed.length
  }
  const centralDirectory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralDirectory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralDirectory, end])
}
