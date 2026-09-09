import { describe, expect, it } from 'vitest'
import { addressParts, mapsSearchUrl } from './lead-address.js'

const row = {
  candidateId: 'c1', taskId: 't1', displayName: 'Rodent Control New Jersey',
  emails: [], phones: [], socials: [], providers: [], sources: [],
  updatedAt: '2026-09-04T00:00:00.000Z', imported: false,
}

describe('详情抽屉的地址', () => {
  it('按国家 → 省州 → 城市 → 街道排列', () => {
    // 从大到小读，用户一眼能核对采集范围有没有跑偏。
    expect(addressParts({ ...row, country: 'United States', region: 'New Jersey', city: 'Lakewood', address: '176-180 NJ-70 #17' })
      .map(({ value }) => value)).toEqual(['United States', 'New Jersey', 'Lakewood', '176-180 NJ-70 #17'])
  })

  it('没采到的层级不占位', () => {
    // 缺的就不显示——留空比编一个更有用。
    expect(addressParts({ ...row, address: '176-180 NJ-70 #17' }).map(({ labelKey }) => labelKey))
      .toEqual(['lp.d.addrStreet'])
    expect(addressParts(row)).toEqual([])
  })

  it('街道里的换行和多余空白压平', () => {
    expect(addressParts({ ...row, address: '176-180 NJ-70\n  #17 ' })[0]?.value).toBe('176-180 NJ-70 #17')
  })

  it('地图链接用企业名加完整地址，而不是会过期的地图详情页', () => {
    const url = new URL(mapsSearchUrl({ ...row, country: 'United States', city: 'Lakewood', address: '176-180 NJ-70 #17' }))
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/search/')
    expect(url.searchParams.get('query')).toBe('Rodent Control New Jersey 176-180 NJ-70 #17 Lakewood United States')
  })

  it('企业名是多行时只取第一行', () => {
    const url = new URL(mapsSearchUrl({ ...row, displayName: 'Acme Ltd\nIn stock', city: 'Berlin' }))
    expect(url.searchParams.get('query')).toBe('Acme Ltd Berlin')
  })
})
