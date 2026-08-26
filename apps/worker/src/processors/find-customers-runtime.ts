import type { NodeConfig } from '@aivoya/config'
import type { LlmProvider } from '@aivoya/provider-sdk'

import type { AgentMemoryRuntime } from '../agents/agent-memory-runtime.js'
import type { AgentRunPipeline } from '../agents/agent-run-pipeline.js'
import { FindCustomersProcessor } from './find-customers.processor.js'

const DEFAULT_BUYER_INTEL_BASE_URL = 'http://127.0.0.1:3344'

export type FindCustomersRunPipelines = Readonly<{
  guanlan: AgentRunPipeline
  lieying: AgentRunPipeline
  zhiyin: AgentRunPipeline
}>

export type FindCustomersRuntime = Readonly<{
  processor: FindCustomersProcessor
  start: () => Promise<void>
  stop: () => Promise<void>
}>

/**
 * Mirrors createProductParseRuntime in main.ts: builds the FindCustomersProcessor
 * with fetch=globalThis.fetch and the buyer-intelligence base URL resolved from
 * config env (BUYER_INTEL_BASE_URL) with a 127.0.0.1:3344 default. The three run
 * pipelines (观澜/猎影/知音) are the same instances main.ts constructs for the
 * recovery/signal-reflection loops, passed straight through.
 *
 * Returns undefined when the LLM is not configured (processors role disabled),
 * matching how createProductParseRuntime gates on storage/llm availability, so
 * main.ts can call it unconditionally after productParseRuntime.
 */
export function createFindCustomersRuntime(
  config: NodeConfig,
  llm: LlmProvider | undefined,
  agentMemory: AgentMemoryRuntime | undefined,
  runPipelines: FindCustomersRunPipelines,
): FindCustomersRuntime | undefined {
  if (!llm) return undefined
  const buyerIntelBaseUrl = resolveBuyerIntelBaseUrl(config)
  return {
    processor: new FindCustomersProcessor({
      llm,
      ...(agentMemory ? { memoryRuntime: agentMemory } : {}),
      runPipelines,
      fetch: globalThis.fetch,
      buyerIntelBaseUrl,
    }),
    start: async () => undefined,
    stop: async () => undefined,
  }
}

function resolveBuyerIntelBaseUrl(config: NodeConfig): string {
  const fromConfig = (config as { buyerIntelBaseUrl?: unknown }).buyerIntelBaseUrl
  if (typeof fromConfig === 'string' && fromConfig.trim().length > 0) return fromConfig.trim()
  const fromEnv = process.env.BUYER_INTEL_BASE_URL
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) return fromEnv.trim()
  return DEFAULT_BUYER_INTEL_BASE_URL
}
