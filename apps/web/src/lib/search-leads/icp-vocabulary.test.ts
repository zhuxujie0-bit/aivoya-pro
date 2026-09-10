import { describe, expect, it } from 'vitest'

import { apolloBuyerVocabulary } from '@/server/icp-provider-mapping'
import { ICP_BUYER_ROLES, icpRoleFromDisplayRole, icpRoleLabelKey, isIcpBuyerRole } from './icp-vocabulary'
import { buildStrategy, buildTask3SearchInput } from '@/components/pages/search/data'

describe('ICP 词表', () => {
  it('每个角色都有文案键，界面不会直接显示枚举值', () => {
    for (const role of ICP_BUYER_ROLES) {
      expect(icpRoleLabelKey(role)).toMatch(/^search\.icpRole\./)
    }
  })

  it('拒绝不认识的角色，而不是当成某个默认值', () => {
    expect(isIcpBuyerRole('procurement')).toBe(true)
    expect(isIcpBuyerRole('Purchasing Manager')).toBe(false)
    expect(isIcpBuyerRole(undefined)).toBe(false)
  })
})

describe('供应商映射', () => {
  it('把内部角色翻译成 Apollo 的词汇', () => {
    expect(apolloBuyerVocabulary('procurement')).toEqual({
      personTitles: ['Purchasing Manager', 'Procurement Manager', 'Head of Purchasing'],
      seniorities: ['manager', 'head', 'director'],
      departments: ['purchasing', 'supply_chain'],
    })
  })

  it('每个内部角色都有对应的供应商词汇，不会漏一个', () => {
    for (const role of ICP_BUYER_ROLES) {
      expect(apolloBuyerVocabulary(role)?.personTitles.length).toBeGreaterThan(0)
    }
  })

  it('角色认不出来时返回 undefined，绝不猜一个替用户决定', () => {
    expect(apolloBuyerVocabulary('Purchasing Manager')).toBeUndefined()
    expect(apolloBuyerVocabulary(undefined)).toBeUndefined()
  })
})

describe('浏览器发出去的检索条件', () => {
  const query = '美国 Tier1 内饰采购总监'

  it('只发内部角色枚举，不把供应商词汇带进浏览器', () => {
    const input = buildTask3SearchInput(query)

    expect(input.icp?.role).toBe('procurement')
    // 这三样是 Apollo 的私有词汇，只应出现在服务端的映射表里。
    expect(input.icp).not.toHaveProperty('personTitles')
    expect(input.icp).not.toHaveProperty('seniorities')
    expect(input.icp).not.toHaveProperty('departments')
  })

  it('界面显示的行业保持用户原话，不做加工', () => {
    // 显示的受众是人，结构化条件的受众是供应商——两者不共用同一个加工结果。
    expect(buildStrategy(query).industry).toBe(query)
  })

  it('结构化条件里的行业仍然是拆过的，供检索使用', () => {
    expect(buildTask3SearchInput(query).icp?.industryKeywords).toEqual(['美国 Tier1 内饰'])
  })

  it('识别不出角色时不编一个出来', () => {
    const input = buildTask3SearchInput('找德国的座椅系统制造商')

    expect(input.icp?.role).toBeUndefined()
  })
})
