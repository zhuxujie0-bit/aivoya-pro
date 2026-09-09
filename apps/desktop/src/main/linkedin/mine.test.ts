import { describe, expect, it } from 'vitest'
import { attachEmailStatuses, buildDecisionMakers, collectEmailAddresses, companyPeopleUrl, mineTargetFor } from './mine.js'

describe('companyPeopleUrl', () => {
  it('公司页 → People 页', () => {
    expect(companyPeopleUrl('https://www.linkedin.com/company/acme-inc/'))
      .toBe('https://www.linkedin.com/company/acme-inc/people/')
    expect(companyPeopleUrl('https://linkedin.com/company/acme-inc/about/'))
      .toBe('https://www.linkedin.com/company/acme-inc/people/')
  })

  it('个人页/非领英/非 https 一律不可挖', () => {
    expect(companyPeopleUrl('https://www.linkedin.com/in/john/')).toBeUndefined()
    expect(companyPeopleUrl('https://example.com/company/x')).toBeUndefined()
    expect(companyPeopleUrl('http://www.linkedin.com/company/x')).toBeUndefined()
  })
})

describe('mineTargetFor', () => {
  it('有公司领英链接 + 有域名才可挖', () => {
    const target = mineTargetFor({
      candidateId: 'c1',
      primaryDomain: 'acme.com',
      contacts: [
        { kind: 'linkedin', value: 'https://www.linkedin.com/company/acme-inc/' },
        { kind: 'email', value: 'info@acme.com' },
      ],
    })
    expect(target).toEqual({ candidateId: 'c1', peopleUrl: 'https://www.linkedin.com/company/acme-inc/people/', domain: 'acme.com' })
  })

  it('只有个人领英链接不可挖', () => {
    expect(mineTargetFor({
      candidateId: 'c1',
      primaryDomain: 'acme.com',
      contacts: [{ kind: 'linkedin', value: 'https://www.linkedin.com/in/john/' }],
    })).toBeUndefined()
  })

  it('无域名不可挖（推导不了邮箱）', () => {
    expect(mineTargetFor({
      candidateId: 'c1',
      contacts: [{ kind: 'linkedin', value: 'https://www.linkedin.com/company/acme-inc/' }],
    })).toBeUndefined()
  })
})

describe('buildDecisionMakers', () => {
  it('只留命中岗位的人并推导邮箱（初始 unknown）', () => {
    const makers = buildDecisionMakers('c1', [
      { name: 'John Smith', title: 'Purchasing Manager', profileUrl: 'https://www.linkedin.com/in/john/' },
      { name: 'Jane Roe', title: 'Software Engineer' },
      { name: 'Amir Khan', title: 'Branch Manager' },
    ], 'acme.com')
    expect(makers).toEqual([
      {
        candidateId: 'c1', name: 'John Smith', title: 'Purchasing Manager', roleLabel: 'Purchasing',
        linkedinProfileUrl: 'https://www.linkedin.com/in/john/',
        emails: [
          { address: 'john.smith@acme.com', status: 'unknown' },
          { address: 'john@acme.com', status: 'unknown' },
          { address: 'smith.john@acme.com', status: 'unknown' },
        ],
        derivedFromDomain: 'acme.com',
      },
      {
        candidateId: 'c1', name: 'Amir Khan', title: 'Branch Manager', roleLabel: 'Branch Manager',
        emails: [
          { address: 'amir.khan@acme.com', status: 'unknown' },
          { address: 'amir@acme.com', status: 'unknown' },
          { address: 'khan.amir@acme.com', status: 'unknown' },
        ],
        derivedFromDomain: 'acme.com',
      },
    ])
  })
})

describe('collectEmailAddresses / attachEmailStatuses', () => {
  it('收集去重全部地址，再按验证结果改写状态', () => {
    const makers = buildDecisionMakers('c1', [{ name: 'John Smith', title: 'Buyer' }], 'acme.com')
    expect(collectEmailAddresses(makers)).toEqual(['john.smith@acme.com', 'john@acme.com', 'smith.john@acme.com'])
    const verified = attachEmailStatuses(makers, new Map([
      ['john.smith@acme.com', 'valid'],
      ['john@acme.com', 'invalid'],
      // smith.john@ 不在 map 里 → 保持 unknown
    ]))
    expect(verified[0]?.emails).toEqual([
      { address: 'john.smith@acme.com', status: 'valid' },
      { address: 'john@acme.com', status: 'invalid' },
      { address: 'smith.john@acme.com', status: 'unknown' },
    ])
  })
})
