import {
  createBuyerIntelligenceServerContext,
  createInMemoryBuyerIntelligenceStore,
  handleBuyerIntelligenceApiRequest,
} from "./buyer-intelligence-api"

export interface BuyerIntelligenceRuntimeOptions {
  env?: Record<string, string | undefined>
  fetch?: typeof fetch
  now?: () => string
}

export interface BuyerIntelligenceRuntime {
  handle(request: Request): Promise<Response>
}

export function createBuyerIntelligenceRuntime(options: BuyerIntelligenceRuntimeOptions = {}): BuyerIntelligenceRuntime {
  const repository = createInMemoryBuyerIntelligenceStore()

  return {
    handle(request) {
      const context = createBuyerIntelligenceServerContext({
        env: options.env,
        fetch: options.fetch,
        now: options.now,
        repository,
      })
      return handleBuyerIntelligenceApiRequest(request, context)
    },
  }
}
