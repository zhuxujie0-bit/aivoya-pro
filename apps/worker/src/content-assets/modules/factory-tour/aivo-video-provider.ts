export type AivoStoryboardAspectRatio = '16:9' | '9:16'
export type AivoStoryboardDuration = 4 | 6 | 8

export type AivoStoryboardSubmission = Readonly<{
  workspaceId: string
  prompt: string
  imageUrls: readonly string[]
  aspectRatio: AivoStoryboardAspectRatio
  duration: AivoStoryboardDuration
  model: 'auto' | 'kling-elements'
  metadata?: Readonly<Record<string, string>>
  idempotencyKey: string
  signal: AbortSignal
}>

export type AivoStoryboardResult = Readonly<{
  outputUrl: string
  mimeType: 'video/mp4'
  modelId: string
  generationParameters: Readonly<{
    aspectRatio: AivoStoryboardAspectRatio
    duration: AivoStoryboardDuration
  }>
}>

export interface AivoStoryboardVideoProvider {
  submit(input: AivoStoryboardSubmission): Promise<Readonly<{ operationId: string }>>
  poll(input: Readonly<{
    workspaceId: string
    operationId: string
    signal: AbortSignal
  }>): Promise<AivoStoryboardResult>
  download(input: Readonly<{ outputUrl: string; signal: AbortSignal }>): Promise<Readonly<{
    bytes: Uint8Array
    mimeType: 'video/mp4'
  }>>
}

export type AivoStoryboardVideoProviderErrorCode =
  | 'AIVO_FACTORY_TOUR_NOT_CONFIGURED'
  | 'AIVO_FACTORY_TOUR_INPUT_INVALID'
  | 'AIVO_FACTORY_TOUR_INPUT_URL_INVALID'
  | 'AIVO_FACTORY_TOUR_INPUT_HOST_NOT_ALLOWED'
  | 'AIVO_FACTORY_TOUR_AUTH_INVALID'
  | 'AIVO_FACTORY_TOUR_IDEMPOTENCY_CONFLICT'
  | 'AIVO_FACTORY_TOUR_SUBMIT_FAILED'
  | 'AIVO_FACTORY_TOUR_POLL_FAILED'
  | 'AIVO_FACTORY_TOUR_POLL_LIMIT'
  | 'AIVO_FACTORY_TOUR_FAILED'
  | 'AIVO_FACTORY_TOUR_CANCELLED'
  | 'AIVO_FACTORY_TOUR_OUTPUT_INVALID'
  | 'AIVO_FACTORY_TOUR_DOWNLOAD_FAILED'
  | 'AIVO_FACTORY_TOUR_ABORTED'
  | 'AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED'
  | 'AIVO_FACTORY_TOUR_SOURCE_SIGNING_INVALID'
  | 'AIVO_FACTORY_TOUR_SOURCE_SIGNING_FAILED'
  | 'AIVO_FACTORY_TOUR_OUTPUT_HOST_NOT_ALLOWED'
  | 'AIVO_FACTORY_TOUR_OUTPUT_ADDRESS_NOT_ALLOWED'
  | 'AIVO_FACTORY_TOUR_MEDIA_INSPECTION_UNAVAILABLE'
  | 'AIVO_FACTORY_TOUR_MEDIA_SPEC_MISMATCH'
  | 'AIVO_FACTORY_TOUR_PROVIDER_PARAMETERS_MISMATCH'

export class AivoStoryboardVideoProviderError extends Error {
  constructor(
    readonly code: AivoStoryboardVideoProviderErrorCode,
    readonly retryable: boolean,
  ) {
    super(code)
    this.name = 'AivoStoryboardVideoProviderError'
  }
}

export type AivoStoryboardVideoProviderOptions = Readonly<{
  baseUrl: string | undefined
  serviceToken: string | undefined
  inputHosts: readonly string[]
  outputHosts: readonly string[]
  pollIntervalMs: number
  maxPollAttempts: number
  maxDownloadBytes: number
  fetch?: typeof fetch
  sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>
  resolveDns?: (hostname: string) => Promise<readonly AivoResolvedAddress[]>
  openPinnedDownload?: (
    url: string,
    init: RequestInit,
    pin: AivoPinnedAddress,
  ) => Promise<AivoPinnedDownload>
}>

export type AivoResolvedAddress = Readonly<{ address: string; family: 4 | 6 }>
export type AivoPinnedAddress = Readonly<{ hostname: string; address: string; family: 4 | 6 }>
export type AivoPinnedDownload = Readonly<{ response: Response; close(): Promise<void> }>

export function createAivoStoryboardVideoProvider(
  options: AivoStoryboardVideoProviderOptions,
): AivoStoryboardVideoProvider {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const sleep = options.sleep ?? abortableSleep
  const resolveDns = options.resolveDns ?? defaultResolveDns
  const openPinnedDownload = options.openPinnedDownload ?? defaultOpenPinnedDownload

  return {
    async submit(input) {
      const configured = configuredClient(options, fetchImpl)
      if (configured.inputHosts.length === 0) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_NOT_CONFIGURED', false)
      }
      validateSubmission(input, configured.inputHosts)
      throwIfAborted(input.signal)
      let response: Response
      try {
        response = await fetchImpl(`${configured.baseUrl}/api/v1/media/video-jobs`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${configured.serviceToken}`,
            'content-type': 'application/json',
            'idempotency-key': input.idempotencyKey,
            'x-aivo-workspace': input.workspaceId,
          },
          body: JSON.stringify({
            operation: 'storyboard',
            request: {
              prompt: input.prompt,
              imageUrls: input.imageUrls,
              aspectRatio: input.aspectRatio,
              duration: input.duration,
              model: input.model,
              ...(input.metadata ? { metadata: input.metadata } : {}),
            },
          }),
          signal: input.signal,
        })
      } catch {
        if (input.signal.aborted) throw aborted()
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_SUBMIT_FAILED', true)
      }
      if (!response.ok) throw await mapHttpError(response, 'submit')
      const payload = await safeJson(response)
      const operationId = stringField(payload.id)
      if (!operationId || operationId.length > 512 || payload.operation !== 'storyboard') {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_SUBMIT_FAILED', false)
      }
      return { operationId }
    },

    async poll({ workspaceId, operationId, signal }) {
      const configured = configuredClient(options, fetchImpl)
      if (!WORKSPACE_ID.test(workspaceId)
        || !operationId.trim() || operationId.length > 512) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_POLL_FAILED', false)
      }
      for (let attempt = 0; attempt < options.maxPollAttempts; attempt += 1) {
        throwIfAborted(signal)
        let response: Response
        try {
          response = await fetchImpl(
            `${configured.baseUrl}/api/v1/media/jobs/${encodeURIComponent(operationId)}`,
            {
              method: 'GET',
              headers: {
                authorization: `Bearer ${configured.serviceToken}`,
                'x-aivo-workspace': workspaceId,
              },
              signal,
            },
          )
        } catch {
          if (signal.aborted) throw aborted()
          await sleepBeforeNextAttempt(attempt, options.maxPollAttempts, options.pollIntervalMs, signal, sleep)
          continue
        }
        if (!response.ok) {
          if (isTransientStatus(response.status)) {
            await sleepBeforeNextAttempt(attempt, options.maxPollAttempts, options.pollIntervalMs, signal, sleep)
            continue
          }
          throw await mapHttpError(response, 'poll')
        }
        const payload = await safeJson(response)
        if (payload.id !== operationId || payload.operation !== 'storyboard') {
          throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_POLL_FAILED', false)
        }
        if (payload.state === 'failed') {
          throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_FAILED', false)
        }
        if (payload.state === 'cancelled') {
          throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_CANCELLED', false)
        }
        if (payload.state === 'succeeded') return parseSucceededResult(payload)
        if (payload.state !== 'queued' && payload.state !== 'running') {
          throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_POLL_FAILED', false)
        }
        await sleepBeforeNextAttempt(attempt, options.maxPollAttempts, options.pollIntervalMs, signal, sleep)
      }
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_POLL_LIMIT', true)
    },

    async download({ outputUrl, signal }) {
      const configured = configuredClient(options, fetchImpl)
      if (configured.outputHosts.length === 0) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_NOT_CONFIGURED', false)
      }
      if (!isSafePublicHttpsUrl(outputUrl)) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false)
      }
      const hostname = new URL(outputUrl).hostname.toLowerCase()
      if (!configured.outputHosts.includes(hostname)) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_HOST_NOT_ALLOWED', false)
      }
      throwIfAborted(signal)
      let resolved: readonly AivoResolvedAddress[]
      try {
        resolved = await resolveDns(hostname)
      } catch {
        if (signal.aborted) throw aborted()
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_DOWNLOAD_FAILED', true)
      }
      if (resolved.length === 0 || resolved.some(({ address, family }) => !isGlobalAddress(address, family))) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_ADDRESS_NOT_ALLOWED', false)
      }
      const pin = { hostname, ...resolved[0]! }
      let opened: AivoPinnedDownload
      try {
        opened = await openPinnedDownload(outputUrl, { method: 'GET', redirect: 'error', signal }, pin)
      } catch {
        if (signal.aborted) throw aborted()
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_DOWNLOAD_FAILED', true)
      }
      try {
        const response = opened.response
        if (!response.ok) {
          throw new AivoStoryboardVideoProviderError(
            'AIVO_FACTORY_TOUR_DOWNLOAD_FAILED',
            isTransientStatus(response.status),
          )
        }
        const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
        const contentLength = Number(response.headers.get('content-length'))
        if (contentType !== 'video/mp4'
          || (Number.isFinite(contentLength) && contentLength > options.maxDownloadBytes)) {
          throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false)
        }
        let bytes: Uint8Array
        try {
          bytes = await readBoundedBody(response, options.maxDownloadBytes)
        } catch (error) {
          if (error instanceof AivoStoryboardVideoProviderError) throw error
          if (signal.aborted) throw aborted()
          throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_DOWNLOAD_FAILED', true)
        }
        return { bytes, mimeType: 'video/mp4' }
      } finally {
        await opened.close().catch(() => undefined)
      }
    },
  }
}

async function readBoundedBody(response: Response, maximumBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false)
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const next = await reader.read()
    if (next.done) break
    total += next.value.byteLength
    if (total > maximumBytes) {
      await reader.cancel().catch(() => undefined)
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false)
    }
    chunks.push(next.value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function configuredClient(options: AivoStoryboardVideoProviderOptions, fetchImpl: typeof fetch): Readonly<{
  baseUrl: string
  serviceToken: string
  inputHosts: readonly string[]
  outputHosts: readonly string[]
}> {
  const serviceToken = options.serviceToken?.trim()
  const inputHosts = options.inputHosts.map((host) => host.trim().toLowerCase()).filter(Boolean)
  const outputHosts = options.outputHosts.map((host) => host.trim().toLowerCase()).filter(Boolean)
  let baseUrl: URL | undefined
  try {
    baseUrl = options.baseUrl ? new URL(options.baseUrl) : undefined
  } catch {
    baseUrl = undefined
  }
  if (!baseUrl || !isAllowedAivoBaseUrl(baseUrl)
    || !serviceToken || typeof fetchImpl !== 'function'
    || !Number.isInteger(options.maxPollAttempts) || options.maxPollAttempts < 1
    || !Number.isInteger(options.pollIntervalMs) || options.pollIntervalMs < 0
    || !Number.isInteger(options.maxDownloadBytes) || options.maxDownloadBytes < 24) {
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_NOT_CONFIGURED', false)
  }
  return {
    baseUrl: baseUrl.toString().replace(/\/+$/u, ''),
    serviceToken,
    inputHosts,
    outputHosts,
  }
}

function validateSubmission(input: AivoStoryboardSubmission, inputHosts: readonly string[]): void {
  if (!WORKSPACE_ID.test(input.workspaceId)
    || !input.prompt.trim() || input.prompt.length > 4_000
    || input.imageUrls.length < 2 || input.imageUrls.length > 8
    || (input.aspectRatio !== '16:9' && input.aspectRatio !== '9:16')
    || ![4, 6, 8].includes(input.duration)
    || (input.model !== 'auto' && input.model !== 'kling-elements')
    || !input.idempotencyKey.trim() || input.idempotencyKey.length > 200) {
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_INPUT_INVALID', false)
  }
  for (const rawUrl of input.imageUrls) {
    if (rawUrl.length > 2_048 || !isSafePublicHttpsUrl(rawUrl)) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_INPUT_URL_INVALID', false)
    }
    const hostname = new URL(rawUrl).hostname.toLowerCase()
    if (!inputHosts.some((allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`))) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_INPUT_HOST_NOT_ALLOWED', false)
    }
  }
}

function parseSucceededResult(payload: Record<string, unknown>): AivoStoryboardResult {
  const result = recordField(payload.result)
  const outputUrls = Array.isArray(result.outputUrls)
    ? result.outputUrls.map(stringField).filter((value): value is string => Boolean(value))
    : []
  const generationParameters = recordField(result.generationParameters)
  const outputUrl = outputUrls[0]
  const modelId = stringField(result.model)
  const aspectRatio = generationParameters.aspectRatio
  const duration = generationParameters.duration
  if (!outputUrl || outputUrl.length > 2_048 || !isSafePublicHttpsUrl(outputUrl) || result.mimeType !== 'video/mp4'
    || !modelId || modelId.length > 160 || (aspectRatio !== '16:9' && aspectRatio !== '9:16')
    || (duration !== 4 && duration !== 6 && duration !== 8)) {
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_OUTPUT_INVALID', false)
  }
  return {
    outputUrl,
    mimeType: 'video/mp4',
    modelId,
    generationParameters: { aspectRatio, duration },
  }
}

async function mapHttpError(response: Response, phase: 'submit' | 'poll'):
Promise<AivoStoryboardVideoProviderError> {
  const payload = await safeJson(response)
  const providerCode = stringField(payload.code)
  if (response.status === 401 || response.status === 403 || providerCode === 'AIVO_API_KEY_INVALID'
    || providerCode === 'AIVO_API_SCOPE_DENIED' || providerCode === 'AIVO_SERVICE_AUTH_INVALID') {
    return new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_AUTH_INVALID', false)
  }
  if (response.status === 409 || providerCode === 'AIVO_IDEMPOTENCY_CONFLICT'
    || providerCode === 'IDEMPOTENCY_CONFLICT') {
    return new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_IDEMPOTENCY_CONFLICT', false)
  }
  return new AivoStoryboardVideoProviderError(
    phase === 'submit' ? 'AIVO_FACTORY_TOUR_SUBMIT_FAILED' : 'AIVO_FACTORY_TOUR_POLL_FAILED',
    isTransientStatus(response.status),
  )
}

async function safeJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return recordField(await response.json())
  } catch {
    return {}
  }
}

async function sleepBeforeNextAttempt(
  attempt: number,
  maximum: number,
  milliseconds: number,
  signal: AbortSignal,
  sleep: (milliseconds: number, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  if (attempt + 1 >= maximum) {
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_POLL_LIMIT', true)
  }
  try {
    await sleep(milliseconds, signal)
  } catch {
    if (signal.aborted) throw aborted()
    throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_POLL_FAILED', true)
  }
  throwIfAborted(signal)
}

function abortableSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      signal.removeEventListener('abort', abort)
      resolve()
    }
    const timer = setTimeout(done, milliseconds)
    const abort = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

function isAllowedAivoBaseUrl(url: URL): boolean {
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  return (url.protocol === 'https:' || (url.protocol === 'http:' && loopback))
    && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw aborted()
}

function aborted(): AivoStoryboardVideoProviderError {
  return new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_ABORTED', true)
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

function isSafePublicHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return false
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, '')
    if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::1') return false
    if (/^127\./u.test(host) || /^10\./u.test(host) || /^192\.168\./u.test(host)
      || /^169\.254\./u.test(host) || /^172\.(1[6-9]|2\d|3[01])\./u.test(host)
      || /^(?:fc|fd)[0-9a-f]{2}:/u.test(host) || /^fe[89ab][0-9a-f]:/u.test(host)) return false
    return true
  } catch {
    return false
  }
}

function recordField(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/u

async function defaultResolveDns(hostname: string): Promise<readonly AivoResolvedAddress[]> {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true })
  return addresses.map(({ address, family }) => ({ address, family: family as 4 | 6 }))
}

async function defaultOpenPinnedDownload(
  url: string,
  init: RequestInit,
  pin: AivoPinnedAddress,
): Promise<AivoPinnedDownload> {
  const pinnedLookup: LookupFunction = (hostname, lookupOptions, callback) => {
    if (hostname.toLowerCase() !== pin.hostname) {
      const error = new Error('AIVO pinned dispatcher hostname mismatch') as NodeJS.ErrnoException
      error.code = 'EAI_FAIL'
      callback(error, '', pin.family)
      return
    }
    if (lookupOptions.all) callback(null, [{ address: pin.address, family: pin.family }], pin.family)
    else callback(null, pin.address, pin.family)
  }
  const dispatcher = new Agent({ connect: { lookup: pinnedLookup } })
  try {
    const response = await undiciFetch(url, {
      method: 'GET',
      redirect: 'error',
      dispatcher,
      ...(init.signal ? { signal: init.signal } : {}),
    })
    return { response: response as unknown as Response, close: () => dispatcher.close() }
  } catch (error) {
    await dispatcher.close().catch(() => undefined)
    throw error
  }
}

const NON_GLOBAL_ADDRESSES = createNonGlobalAddressBlockList()

function isGlobalAddress(address: string, family: 4 | 6): boolean {
  if (isIP(address) !== family) return false
  if (family === 6 && /^::ffff:/iu.test(address)) return false
  return !NON_GLOBAL_ADDRESSES.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

function createNonGlobalAddressBlockList(): BlockList {
  const block = new BlockList()
  for (const [network, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ] as const) block.addSubnet(network, prefix, 'ipv4')
  for (const [network, prefix] of [
    ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
    ['100::', 64], ['2001::', 23], ['2001:20::', 28], ['2001:db8::', 32], ['2002::', 16],
    ['3fff::', 20], ['5f00::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  ] as const) block.addSubnet(network, prefix, 'ipv6')
  return block
}
import { lookup as dnsLookup } from 'node:dns/promises'
import { BlockList, isIP, type LookupFunction } from 'node:net'

import { Agent, fetch as undiciFetch } from 'undici'
