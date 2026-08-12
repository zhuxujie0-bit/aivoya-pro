import { describe, expect, it } from 'vitest'

import { MemoryBankRouter } from './bank-router.js'
import type { MemoryAccessContext } from './contracts.js'
import type { MemoryBank, MemoryEngine } from './engine.js'
import { MemoryConsolidator } from './memory-consolidator.js'

describe('MemoryConsolidator', () => {
  it('archives expiry and consolidates each bank once with all of its observation scopes', async () => {
    const engine = new ConsolidationEngine()
    const privateBank = 'a'.repeat(64)
    const tenantBank = 'b'.repeat(64)
    const consolidator = new MemoryConsolidator({
      repository: {
        archiveExpired: async () => 2,
        listConsolidationBanks: async () => [
          { bankId: privateBank, bankClass: 'PRIVATE', scope: 'AGENT', scopeKey: 'sales-agent' },
          { bankId: privateBank, bankClass: 'PRIVATE', scope: 'TASK', scopeKey: 'task-1' },
          { bankId: tenantBank, bankClass: 'TENANT', scope: 'TENANT', scopeKey: context.tenantId },
        ],
      },
      engine,
      router: new MemoryBankRouter(),
    })

    const summary = await consolidator.run(context, new Date('2026-08-11T09:00:00.000Z'))

    expect(summary).toEqual({ archived: 2, consolidatedBanks: 2, failedBanks: [] })
    expect(engine.calls).toEqual([
      {
        bankId: privateBank,
        scopes: [
          ['scope:agent'],
          ['scope:task', expect.stringMatching(/^task:/)],
        ],
      },
      { bankId: tenantBank, scopes: [['scope:tenant']] },
    ])
  })

  it('continues other banks and reports only safe bank identifiers on a partial failure', async () => {
    const engine = new ConsolidationEngine()
    engine.failBankId = 'c'.repeat(64)
    const consolidator = new MemoryConsolidator({
      repository: {
        archiveExpired: async () => 0,
        listConsolidationBanks: async () => [
          { bankId: engine.failBankId, bankClass: 'PROJECT', scope: 'PROJECT', scopeKey: 'project-1' },
          { bankId: 'd'.repeat(64), bankClass: 'TENANT', scope: 'TENANT', scopeKey: context.tenantId },
        ],
      },
      engine,
      router: new MemoryBankRouter(),
    })

    await expect(consolidator.run(context, new Date())).resolves.toEqual({
      archived: 0,
      consolidatedBanks: 1,
      failedBanks: [engine.failBankId],
    })
  })
})

const context: MemoryAccessContext = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  agentId: 'sales-agent',
  actorKind: 'LONG_LIVED',
  actorId: '22222222-2222-4222-8222-222222222222',
  requestId: '33333333-3333-4333-8333-333333333333',
}

class ConsolidationEngine implements MemoryEngine {
  readonly calls: Array<{ bankId: string; scopes: readonly (readonly string[])[] }> = []
  failBankId: string | undefined
  async ensureBank() {}
  async retainExperience() { return { externalMemoryIds: [] } }
  async recall() { return [] }
  async invalidate() {}
  async consolidate(bank: MemoryBank, scopes: readonly (readonly string[])[]) {
    if (bank.bankId === this.failBankId) throw new Error('provider secret')
    this.calls.push({ bankId: bank.bankId, scopes })
  }
}
