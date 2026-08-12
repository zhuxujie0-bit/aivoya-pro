import { MemoryBankRouter } from '../bank-router.js'
import { HindsightMemoryEngine } from '../hindsight-engine.js'
import { DefaultMemoryGateway } from '../memory-gateway.js'
import { PrismaBusinessFactSource } from '../prisma-business-facts.js'
import { PrismaMemoryRepository } from '../repository.js'

export function createLiveMemoryGateway(input: Readonly<{
  baseUrl: string
  globalBankSeed: string
  timeoutMs?: number
}>): { gateway: DefaultMemoryGateway; probe(): Promise<void> } {
  const engine = new HindsightMemoryEngine({
    baseUrl: input.baseUrl,
    timeoutMs: input.timeoutMs ?? 120_000,
  })
  return {
    gateway: new DefaultMemoryGateway({
      repository: new PrismaMemoryRepository(),
      engine,
      router: new MemoryBankRouter(input.globalBankSeed),
      businessFacts: new PrismaBusinessFactSource(),
    }),
    probe: () => engine.probe(),
  }
}
