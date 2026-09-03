import type { withTenantTransaction } from '@aivoya/database'
import { OpenAiCompatibleLlmProvider } from '@aivoya/provider-sdk'

import { loadFrozenDigitalHumanKnowledge } from './current-knowledge.js'
import { generateGroundedDigitalHumanScript } from './grounded-script.js'
import { HeyGenV3Client } from './heygen-v3.js'
import {
  generateDigitalHumanLiveVideo,
  type DigitalHumanLiveGenerationOutput,
  type DigitalHumanRecoveryState,
  type DigitalHumanExecutionBinding,
} from './live-core.js'
import { readDigitalHumanLiveConfig, type DigitalHumanLiveConfig } from './live-config.js'
import { downloadValidatedDigitalHumanMp4 } from './mp4-download.js'

type Sleep = (milliseconds: number, signal: AbortSignal) => Promise<void>

export type DigitalHumanLiveRuntime = Readonly<{
  generate(input: Readonly<{
    tenantId: string
    productId: string
    requestId: string
    signal: AbortSignal
    executionBinding: DigitalHumanExecutionBinding
    attemptNumber: number
    knowledgeVersionIds: readonly string[]
    evidenceIds: readonly string[]
    resume?: DigitalHumanRecoveryState
  }>): Promise<DigitalHumanLiveGenerationOutput>
}>

/**
 * Server-only composition root for the detached live core. Constructing it validates every paid
 * provider setting immediately; calling it is the only operation that can perform network work.
 * Only the worker composition root constructs and injects this runtime, so provider keys never
 * enter the browser bundle and missing configuration fails the DIGITAL_HUMAN request closed.
 */
export function createDigitalHumanLiveRuntime(options: Readonly<{
  recordSubmitted(recovery: DigitalHumanRecoveryState): Promise<void>
  config?: DigitalHumanLiveConfig
  env?: Readonly<Record<string, string | undefined>>
  fetch?: typeof fetch
  runTransaction?: typeof withTenantTransaction
  sleep?: Sleep
  llmTimeoutMs?: number
  requestTimeoutMs?: number
  downloadTimeoutMs?: number
  downloadMaxBytes?: number
  downloadMaxRedirects?: number
  maxPollAttempts?: number
  pollIntervalMs?: number
}>): DigitalHumanLiveRuntime {
  const config = options.config ?? readDigitalHumanLiveConfig(options.env ?? process.env)
  const fetcher = options.fetch ?? fetch
  const llm = new OpenAiCompatibleLlmProvider({
    baseUrl: config.llm.baseUrl,
    apiKey: config.llm.apiKey,
    model: config.llm.model,
    timeoutMs: positiveInteger(options.llmTimeoutMs ?? 60_000, 'llmTimeoutMs'),
    maxInputCharacters: 100_000,
    // The grounded script JSON (6-32 sentence candidates, each with verbatim spans + hashes)
    // regularly exceeds 512 tokens; 512 caused hard 400s ("max_tokens or model output limit
    // was reached") on gpt-5.6-luna.
    maxOutputTokens: 4_096,
    fetch: fetcher,
  })
  const videoProvider = new HeyGenV3Client({
    baseUrl: config.heyGen.baseUrl,
    apiKey: config.heyGen.apiKey,
    fetch: fetcher,
    requestTimeoutMs: positiveInteger(options.requestTimeoutMs ?? 15_000, 'requestTimeoutMs'),
  })
  const downloadTimeoutMs = positiveInteger(
    options.downloadTimeoutMs ?? 30_000,
    'downloadTimeoutMs',
  )
  const downloadMaxBytes = positiveInteger(
    options.downloadMaxBytes ?? 512 * 1024 * 1024,
    'downloadMaxBytes',
  )
  const downloadMaxRedirects = nonNegativeInteger(
    options.downloadMaxRedirects ?? 3,
    'downloadMaxRedirects',
  )

  return {
    generate(input) {
      return generateDigitalHumanLiveVideo(
        {
          ...input,
          voiceId: config.heyGen.voiceId,
          avatarImageUrl: config.heyGen.avatarImageUrl,
        },
        {
          knowledgeSource: {
            load(knowledgeInput) {
              return loadFrozenDigitalHumanKnowledge({
                ...knowledgeInput,
                ...(options.runTransaction ? { runTransaction: options.runTransaction } : {}),
              })
            },
          },
          scriptGenerator: {
            generate(scriptInput) {
              return generateGroundedDigitalHumanScript({
                ...scriptInput,
                llm,
                model: {
                  providerId: 'openai-compatible',
                  modelId: config.llm.model,
                },
              })
            },
          },
          videoProvider,
          downloadMp4(downloadInput) {
            return downloadValidatedDigitalHumanMp4({
              ...downloadInput,
              fetch: fetcher,
              timeoutMs: downloadTimeoutMs,
              allowedHosts: config.heyGen.cdnAllowedHosts,
              maxBytes: downloadMaxBytes,
              maxRedirects: downloadMaxRedirects,
            })
          },
          recordSubmitted: options.recordSubmitted,
          ...(options.sleep ? { sleep: options.sleep } : {}),
          ...(options.maxPollAttempts === undefined
            ? {} : { maxPollAttempts: options.maxPollAttempts }),
          ...(options.pollIntervalMs === undefined
            ? {} : { pollIntervalMs: options.pollIntervalMs }),
        },
      )
    },
  }
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${label} must be a positive integer`)
  return value
}

function nonNegativeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${label} must be a non-negative integer`)
  return value
}
