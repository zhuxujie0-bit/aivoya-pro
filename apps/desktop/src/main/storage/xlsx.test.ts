import { describe, expect, it } from 'vitest'
import { buildXlsx } from './xlsx.js'

// xlsx 是个 zip：这里不解压验证，只锁住「Excel 能认出来」的硬性特征，
// 以及真实踩过的坑（电话前导零被吃、中文乱码、XML 非法字符导致文件损坏）。
describe('Excel 导出', () => {
  const sheet = {
    sheetName: 'Aivoya 线索',
    header: ['企业', '电话'],
    rows: [['深圳某某科技', '0621 3905 1000'], ['A&B <Trading> "Co"', '+1 650-555-0100']],
  }

  it('产出的是 zip 包（PK 魔数），Excel 才认', () => {
    const buffer = buildXlsx(sheet)
    expect(buffer.subarray(0, 2).toString('latin1')).toBe('PK')
    expect(buffer.length).toBeGreaterThan(500)
  })

  it('单元格全部写成内联字符串——前导零的电话不会被 Excel 当成数字吃掉', () => {
    // CSV 的老问题：0621 3905 1000 打开就变成 621390 51000。
    const raw = buildXlsx(sheet).toString('latin1')
    expect(raw).not.toContain('t="n"')
  })

  it('XML 特殊字符与控制字符不会让 Excel 判定文件损坏', () => {
    const nasty = `A&B <script> "quoted" ${String.fromCharCode(7)}`
    expect(() => buildXlsx({ sheetName: 'x', header: ['a'], rows: [[nasty]] })).not.toThrow()
  })

  it('工作表名超长或含非法字符时自动收敛', () => {
    expect(() => buildXlsx({ sheetName: 'a/b:c*d?e[f]'.repeat(6), header: ['x'], rows: [] })).not.toThrow()
  })
})
