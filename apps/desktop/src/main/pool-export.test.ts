import { describe, expect, it } from 'vitest'
import { exportableRows, isNonLeadEmail } from './ipc.js'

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
