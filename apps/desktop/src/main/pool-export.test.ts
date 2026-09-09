import { describe, expect, it } from 'vitest'
import { exportableRows, isNonLeadEmail } from './ipc.js'
import { isCompleteLead } from '../shared/ipc.js'
import { poolColumns } from './i18n.js'
import { realWebsite } from './ipc.js'

// 全部取自 2026-09-01 那轮真实采集（151 条里 6 条这种），不是臆想的例子。
describe('剔除「不是线索」的邮箱', () => {
  it.each([
    ['privacy@thermacell.net', '隐私声明邮箱'],
    ['p65.questions@oehha.ca.gov', '加州 Prop 65 政府信箱'],
    ['spam@uce.gov', 'FTC 垃圾邮件举报地址'],
    ['contact@yourstore.com', 'Shopify 建站默认占位地址'],
    ['noreply@acme.com', '无人接收'],
    ['postmaster@acme.com', '邮件系统地址'],
    ['legal@acme.com', '法务'],
  ])('剔除 %s（%s）', (email) => {
    expect(isNonLeadEmail(email)).toBe(true)
  })

  it.each([
    'sales@nixalite.com',
    'info@inzecto.com',
    'prosales-us@biogents.com',
    'jims@nisuscorp.com',
    'support@mosquitomagnet.com',
  ])('保留真实业务邮箱 %s', (email) => {
    expect(isNonLeadEmail(email)).toBe(false)
  })

  it('畸形地址一律当作不可用', () => {
    expect(isNonLeadEmail('not-an-email')).toBe(true)
  })
})

describe('导出前的可触达过滤', () => {
  const rows = [
    { emails: ['sales@a.com'], phones: [] },
    { emails: [], phones: ['+16505550100'] },
    { emails: [], phones: [] },
  ]

  // 口径从「邮箱或电话」收紧成「必须有邮箱」：只有电话的线索进不了邮件触达流程，
  // 导出了也发不了开发信。地图来源同样按这个口径——地图流程也是先读出官网、
  // 再走同一条站内富化，一样能拿到邮箱（见 site-enricher 的 resolveMapsPlace）。
  it('开启时只保留有邮箱的线索', () => {
    expect(exportableRows(rows, true)).toEqual([{ emails: ['sales@a.com'], phones: [] }])
  })

  it('关闭时原样导出（富化瞬时失败的企业还能人工看一眼）', () => {
    expect(exportableRows(rows, false)).toHaveLength(3)
  })
})

describe('四要素齐全（用户口中的「有效线索」）', () => {
  const complete = {
    displayName: 'Acme Fasteners',
    emails: ['sales@acme.com'],
    phones: ['+16505550100'],
    address: '12 Industrial Rd, Springfield',
  }

  it('公司名+邮箱+电话+地址俱全才算齐全', () => {
    expect(isCompleteLead(complete)).toBe(true)
  })

  it.each([
    ['缺邮箱', { ...complete, emails: [] }],
    ['缺电话', { ...complete, phones: [] }],
    ['缺地址', { ...complete, address: undefined }],
    ['地址只有空白', { ...complete, address: '   ' }],
    ['缺公司名', { ...complete, displayName: '' }],
  ])('%s 就不算齐全', (_label, row) => {
    expect(isCompleteLead(row)).toBe(false)
  })

  it('completeOnly 只导出四要素齐全的行，且比 emailOnly 更严', () => {
    const mixed = [
      complete,
      { displayName: 'No Phone Co', emails: ['a@b.com'], phones: [], address: 'x' },
      { displayName: 'Email Only', emails: ['c@d.com'], phones: ['+1'], address: undefined },
    ]
    // emailOnly 会放行全部三条（都有邮箱），completeOnly 只留第一条。
    expect(exportableRows(mixed, true)).toHaveLength(3)
    expect(exportableRows(mixed, true, true)).toEqual([complete])
    // completeOnly 优先于 emailOnly：即便 emailOnly=false 也只导齐全的。
    expect(exportableRows(mixed, false, true)).toEqual([complete])
  })
})

describe('导出表头跟随界面语言', () => {
  it('中文界面导出中文表头', () => {
    expect(poolColumns('zh-CN')).toEqual(['企业', '官网', '邮箱', '电话', '社媒', '地址', '来源', '采集批次', '更新时间'])
  })

  it('英文界面导出英文表头', () => {
    // 英文界面下导出的表要能直接发给海外同事。
    expect(poolColumns('en-US')).toEqual(['Company', 'Website', 'Email', 'Phone', 'Social', 'Address', 'Source', 'Batch', 'Updated'])
  })

  it('两种语言的列数一致', () => {
    // 少一列会让下游按位取值的脚本整体错位，且不会报错。
    expect(poolColumns('en-US')).toHaveLength(poolColumns('zh-CN').length)
  })
})

describe('线索池出口不给地图链接', () => {
  it('库里存的是地图链接时，用域名首页替代', () => {
    // 真实故障：地图渠道的线索，点「打开官网」跳到 Google 地图——按钮名字是假的。
    // 本次修复之前采集的数据库里全是这种，所以出口处也要兜住，不能只靠新采集。
    expect(realWebsite('https://www.google.com/maps/place/Rat+Exterminator/data=!4m7', 'ratexterminatornyc.com'))
      .toBe('https://ratexterminatornyc.com/')
  })

  it('真官网原样返回', () => {
    expect(realWebsite('https://ratexterminatornyc.com/contact', 'ratexterminatornyc.com'))
      .toBe('https://ratexterminatornyc.com/contact')
  })

  it('只有地图链接又没有域名时不给链接', () => {
    // 宁可不给，也不能把用户送去 Google 地图。
    expect(realWebsite('https://www.google.com/maps/place/X/data=!4m7', undefined)).toBeUndefined()
  })
})

