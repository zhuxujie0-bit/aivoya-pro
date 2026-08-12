import { MemoryBankRouter } from '../bank-router.js'
import { HindsightMemoryEngine } from '../hindsight-engine.js'
import { DefaultMemoryGateway } from '../memory-gateway.js'
import { PrismaBusinessFactSource } from '../prisma-business-facts.js'
import { PrismaMemoryRepository } from '../repository.js'

export function createLiveMemoryGateway(input: Readonly<{
  baseUrl: string
  globalBankSeed: string
  timeoutMs?: number
}>): {
  gateway: DefaultMemoryGateway
  probe(): Promise<void>
  cleanup(input: Readonly<{ tenantId: string; agentId: string }>): Promise<void>
} {
  const engine = new HindsightMemoryEngine({
    baseUrl: input.baseUrl,
    timeoutMs: input.timeoutMs ?? 120_000,
  })
  const router = new MemoryBankRouter(input.globalBankSeed)
  return {
    gateway: new DefaultMemoryGateway({
      repository: new PrismaMemoryRepository(),
      engine,
      router,
      businessFacts: new PrismaBusinessFactSource(),
    }),
    probe: () => engine.probe(),
    cleanup: async (cleanup) => {
      const context = {
        ...cleanup, actorKind: 'LONG_LIVED' as const,
        actorId: '00000000-0000-4000-8000-000000000000',
        requestId: '00000000-0000-4000-8000-000000000000',
      }
      const banks = router.routeRecall(context, {
        query: 'live test cleanup', includeGlobal: true, maxItems: 1, maxTokens: 128,
      })
      await Promise.all(banks.map(({ bankId }) => fetch(
        `${input.baseUrl.replace(/\/$/u, '')}/v1/default/banks/${encodeURIComponent(bankId)}`,
        { method: 'DELETE' },
      ).then(() => undefined).catch(() => undefined)))
    },
  }
}
