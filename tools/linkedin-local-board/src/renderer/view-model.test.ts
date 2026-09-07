import { describe, expect, it } from 'vitest'

import {
  buildAccountView,
  buildFieldRows,
  buildProgress,
  buildRecentRows,
} from './view-model'

describe('LinkedIn collector view model', () => {
  it('优先按实际访问数计算成功率，单独保留人工处理数量', () => {
    expect(buildProgress({ total: 10, completed: 3, failed: 2, visitedProfiles: 6, needsHuman: 4 })).toEqual({
      processed: 6,
      pending: 7,
      percent: 50,
      needsHuman: 4,
    })
  })

  it('实际处理数为 0 时成功率为 0%，不会除零', () => {
    expect(buildProgress({ total: 5, completed: 0, failed: 0, visitedProfiles: 0, needsHuman: 0 }).percent).toBe(0)
  })

  it('实际处理数大于成功数时按成功数/处理数计算，不受目标数上限影响', () => {
    expect(buildProgress({ total: 2, completed: 3, failed: 0, visitedProfiles: 6, needsHuman: 0 })).toMatchObject({
      processed: 6,
      percent: 50,
    })
  })

  it('成功数等于实际处理数时成功率为 100%', () => {
    expect(buildProgress({ total: 5, completed: 5, failed: 0, visitedProfiles: 5, needsHuman: 0 }).percent).toBe(100)
  })

  it('访问数被漏记为 0 时分母仍要装得下分子，不出现「3 位 / 0 位 / 0%」', () => {
    // 上游漏记 visitedProfiles 时，只信 visited 会让分子大于分母且比例为零，界面自相矛盾。
    expect(buildProgress({ total: 5, completed: 3, failed: 0, visitedProfiles: 0, needsHuman: 0 })).toMatchObject({
      processed: 3,
      percent: 100,
    })
  })

  it('空账号使用真实未登录文案，不伪造连接状态', () => {
    expect(buildAccountView(null, { status: '等待登录' })).toEqual({
      name: '尚未登录',
      role: '请在右侧登录 LinkedIn',
      company: null,
      location: null,
      observedAt: null,
      avatarAvailable: false,
      avatarUrl: null,
    })
  })

  it('浏览器未确认登录时不展示残留账号快照', () => {
    expect(buildAccountView({ fullName: 'Ming Sir', title: '采购负责人' }, { status: '页面已打开' })).toMatchObject({
      name: '尚未登录', role: '请在右侧登录 LinkedIn', company: null, location: null,
    })
  })

  it('字段空值保留 UNKNOWN 语义并显示尚未获取', () => {
    const rows = buildFieldRows({
      fullName: null,
      title: null,
      companyName: null,
      linkedinUrl: null,
      sourceUrl: null,
      collectedAt: null,
      fieldStates: { fullName: '未获取' },
      evidence: [],
    })
    expect(rows[0]).toMatchObject({ name: '联系人姓名', value: null, valueLabel: '尚未获取', status: '未获取' })
    expect(rows[1]).toMatchObject({ name: '当前职位', value: null, valueLabel: '尚未获取', status: '等待获取' })
  })

  it('最近结果只映射接口提供的真实记录', () => {
    expect(buildRecentRows([{
      recordId: 'r-1',
      fullName: '真实联系人',
      title: '采购经理',
      companyName: '真实公司',
      linkedinUrl: 'https://www.linkedin.com/in/real',
      sourceUrl: 'https://www.linkedin.com/in/real',
      collectedAt: '2026-09-01T00:00:00.000Z',
      status: '已获取',
    }])).toEqual([{
      recordId: 'r-1', name: '真实联系人', title: '采购经理', company: '真实公司',
      linkedinUrl: 'https://www.linkedin.com/in/real',
      sourceUrl: 'https://www.linkedin.com/in/real',
      collectedAt: '2026-09-01T00:00:00.000Z', status: '已获取',
    }])
  })
})
