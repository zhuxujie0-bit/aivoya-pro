import { describe, expect, it } from 'vitest'

import {
  buildAccountView,
  buildFieldRows,
  buildProgress,
  buildRecentRows,
} from './view-model'

describe('LinkedIn collector view model', () => {
  it('只按 completed 和 failed 计算进度，单独保留人工处理数量', () => {
    expect(buildProgress({ total: 10, completed: 3, failed: 2, needsHuman: 4 })).toEqual({
      processed: 5,
      pending: 5,
      percent: 50,
      needsHuman: 4,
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
