import { LeadCandidatePayloadSchema, type LeadCandidatePayload } from '@aivoya/contracts/lead-import'
import { describe, expect, it } from 'vitest'
import { dedupeForImport } from './import-batch.js'

// 真实故障：连锁门店按可注册域合并后，contacts 直接拼接超过契约上限 100，
// preload 的 zod 解析抛错，界面只显示笼统的「读取线索失败，请重试」。
function candidateWith(id: string, domain: string, contactCount: number): LeadCandidatePayload {
  return {
    candidateId: `10000000-0000-4000-8000-00000000000${id}`,
    displayName: `Shop ${id}`,
    companyRoles: ['distributor'],
    primaryDomain: domain,
    websiteUrl: `https://${domain}/`,
    contacts: Array.from({ length: contactCount }, (_, index) => ({
      kind: 'phone' as const,
      value: `+1650555${String(index).padStart(4, '0')}`,
      normalizedValue: `+1650555${String(index).padStart(4, '0')}`,
    })),
    externalIdentities: [],
    sources: [],
    evidence: [],
    confidence: 0.5,
  }
}

describe('导入前同域合并', () => {
  it('合并结果必须仍然满足契约上限，否则整个导入流程打不开', () => {
    const { candidates, merged } = dedupeForImport([
      candidateWith('1', 'chain.example', 80),
      candidateWith('2', 'chain.example', 80),
    ])

    expect(merged).toBe(1)
    expect(candidates).toHaveLength(1)
    expect(candidates[0]!.contacts.length).toBeLessThanOrEqual(100)
    expect(LeadCandidatePayloadSchema.safeParse(candidates[0]).success).toBe(true)
  })

  it('不同域名不合并', () => {
    const { candidates, merged } = dedupeForImport([
      candidateWith('1', 'one.example', 2),
      candidateWith('2', 'two.example', 2),
    ])
    expect(merged).toBe(0)
    expect(candidates).toHaveLength(2)
  })
})
