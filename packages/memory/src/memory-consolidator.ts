import { MemoryBankRouter } from './bank-router.js'
import type { MemoryAccessContext } from './contracts.js'
import type { MemoryBank, MemoryBankClass, MemoryEngine } from './engine.js'
import type { MemoryRepository } from './repository.js'

type ConsolidationRepository = Pick<
  MemoryRepository,
  'archiveExpired' | 'listConsolidationBanks'
>

export type ConsolidationSummary = Readonly<{
  archived: number
  consolidatedBanks: number
  failedBanks: readonly string[]
}>

export class MemoryConsolidator {
  private readonly repository: ConsolidationRepository
  private readonly engine: MemoryEngine
  private readonly router: MemoryBankRouter

  constructor(input: Readonly<{
    repository: ConsolidationRepository
    engine: MemoryEngine
    router: MemoryBankRouter
  }>) {
    this.repository = input.repository
    this.engine = input.engine
    this.router = input.router
  }

  async run(context: MemoryAccessContext, now = new Date()): Promise<ConsolidationSummary> {
    const archived = await this.repository.archiveExpired(context, now)
    const rows = await this.repository.listConsolidationBanks(context)
    const grouped = new Map<string, {
      bankClass: MemoryBankClass
      scopes: string[][]
    }>()
    for (const row of rows) {
      const current = grouped.get(row.bankId) ?? { bankClass: row.bankClass, scopes: [] }
      const tags = [...this.router.tagsForScope(row.scope, row.scopeKey)]
      if (!current.scopes.some((scope) => sameStrings(scope, tags))) current.scopes.push(tags)
      grouped.set(row.bankId, current)
    }

    const failedBanks: string[] = []
    let consolidatedBanks = 0
    for (const [bankId, group] of grouped) {
      const bank: MemoryBank = { bankId, bankClass: group.bankClass, tags: [] }
      try {
        await this.engine.consolidate(bank, group.scopes)
        consolidatedBanks += 1
      } catch {
        failedBanks.push(bankId)
      }
    }
    return { archived, consolidatedBanks, failedBanks }
  }
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

