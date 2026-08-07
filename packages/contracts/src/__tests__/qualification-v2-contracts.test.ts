import { describe, expect, it } from 'vitest'

describe('Qualification V2 contracts', () => {
  it('exports the strict Qualification V2 input and result schemas', async () => {
    const contracts: Record<string, unknown> = await import('../index.js')

    expect(contracts).toHaveProperty('qualificationV2InputSchema')
    expect(contracts).toHaveProperty('qualificationV2ResultSchema')
    expect(contracts).toHaveProperty('qualificationV2ShadowComparisonSchema')
  })
})
