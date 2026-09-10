import { describe, expect, it } from 'vitest'
import { matchTargetRole } from './roles.js'

describe('matchTargetRole', () => {
  it('命中采购/买手职能', () => {
    expect(matchTargetRole('Purchasing Manager')?.label).toBe('Purchasing')
    expect(matchTargetRole('Senior Buyer, EMEA')?.label).toBe('Buyer')
    expect(matchTargetRole('Head of Product Sourcing')?.label).toBe('Product Sourcing')
    expect(matchTargetRole('Sales Manager')?.label).toBe('Sales Manager')
  })

  it('分店经理优先级最高', () => {
    // 同时含 Branch Manager 与 Sales，取优先级最高的 Branch Manager。
    expect(matchTargetRole('Branch Manager & Sales')?.label).toBe('Branch Manager')
    expect(matchTargetRole('分店经理')?.label).toBe('分店经理')
  })

  it('大小写不敏感、含即命中', () => {
    expect(matchTargetRole('SENIOR PURCHASING LEAD')?.label).toBe('Purchasing')
    expect(matchTargetRole('sourcing specialist')?.label).toBe('Sourcing')
  })

  it('无关职位不命中', () => {
    expect(matchTargetRole('Software Engineer')).toBeUndefined()
    expect(matchTargetRole('')).toBeUndefined()
    expect(matchTargetRole(null)).toBeUndefined()
    expect(matchTargetRole(undefined)).toBeUndefined()
  })
})
