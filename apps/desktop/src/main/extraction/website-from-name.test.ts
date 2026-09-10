import { describe, expect, it } from 'vitest'
import { websiteFromName } from './website-from-name.js'

// 全部取自一轮真实图片搜索——Google 改了 /goto 编码后整批带 unwrapFailed 被丢，
// 但其中一大批的名字本身就是域名，本可直接救回。
describe('从候选名救回官网', () => {
  it.each([
    ['flowtron.com', 'https://flowtron.com/'],
    ['mosqil.com', 'https://mosqil.com/'],
    ['zevoinsect.com', 'https://zevoinsect.com/'],
    ['verk.store', 'https://verk.store/'],
    ['DoMyOwn.com', 'https://domyown.com/'],
    ['GoSupps.com', 'https://gosupps.com/'],
    ['www.example.com', 'https://example.com/'],
    ['https://vikiwat.com', 'https://vikiwat.com/'],
    ['stemforbugs.com', 'https://stemforbugs.com/'],
    ['bigapplehardware.com', 'https://bigapplehardware.com/'],
  ])('%s → %s', (name, expected) => {
    expect(websiteFromName(name)).toBe(expected)
  })

  it.each([
    ['Thermacell'],           // 品牌名，不是域名
    ['MGK'],
    ['Walmart · In stock'],   // 带库存后缀
    ['Amazon.com · In stock'],
    ['mosquito.killer'],      // 像域名但 .killer 不是真 TLD
    ['Nanjing Ronch Chemical Co., Ltd.'],
    ['Insectocutor Fly Killers Manufacturer,Supplier,Exporter'],
    ['com'],
    [''],
    [undefined],
  ])('%s 不当作域名', (name) => {
    expect(websiteFromName(name as string | undefined)).toBeUndefined()
  })

  it('不从「公司名 - 域名」里硬抠域名', () => {
    // 这种更该走正常富化核实，硬抠容易抠到 CDN / 图床域名。
    expect(websiteFromName('Acme Corp - example.com')).toBeUndefined()
    expect(websiteFromName('Cognition UAE - Cognition UAE')).toBeUndefined()
  })
})
