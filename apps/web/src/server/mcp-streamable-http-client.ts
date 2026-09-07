export interface McpFetch {
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export interface McpClientOptions {
  url: string
  token: string
  fetch?: McpFetch
  timeoutMs?: number
  clientName?: string
  clientVersion?: string
}

export class McpClientError extends Error {
  readonly statusCode?: number
  readonly requestId?: string
  readonly retryable: boolean

  constructor(message: string, options: { statusCode?: number; requestId?: string; retryable?: boolean } = {}) {
    super(message)
    this.name = "McpClientError"
    this.statusCode = options.statusCode
    this.requestId = options.requestId
    this.retryable = options.retryable ?? true
  }
}

/** Parse Streamable HTTP's JSON or SSE response without retaining credentials. */
export function parseMcpResponse(body: string, contentType = ""): unknown {
  const dataLines = body.split(/\r?\n/u)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter((line) => line && line !== "[DONE]")
  const candidates = dataLines.length ? dataLines : [body.trim()]
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const parsed = parseJsonOrEmbedded(candidates[index])
    if (parsed !== undefined) return unwrapMcpResult(parsed)
  }
  if (contentType.includes("text/event-stream") && dataLines.length === 0) return undefined
  return undefined
}

function parseJsonOrEmbedded(text: string): unknown | undefined {
  if (!text) return undefined
  try { return JSON.parse(text) as unknown } catch { /* try an embedded JSON object below */ }
  const object = text.match(/\{[\s\S]*\}/u)?.[0]
  if (!object) return undefined
  try { return JSON.parse(object) as unknown } catch { return undefined }
}

function unwrapMcpResult(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value
  const root = value as Record<string, unknown>
  if (root.error) return value
  const result = root.result
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const resultRecord = result as Record<string, unknown>
    if (resultRecord.structuredContent !== undefined) return unwrapStructured(resultRecord.structuredContent)
    const text = textContent(resultRecord.content)
    if (text) return parseJsonOrEmbedded(text) ?? text
    return result
  }
  if (root.structuredContent !== undefined) return unwrapStructured(root.structuredContent)
  const text = textContent(root.content)
  if (text) return parseJsonOrEmbedded(text) ?? text
  return value
}

function unwrapStructured(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  return record.result !== undefined ? record.result : value
}

function textContent(value: unknown): string {
  if (!Array.isArray(value)) return ""
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    .filter((item) => item.type === undefined || item.type === "text")
    .map((item) => typeof item.text === "string" ? item.text : "")
    .join("")
}

export class McpStreamableHttpClient {
  private readonly options: Required<Pick<McpClientOptions, "url" | "token">> & Omit<McpClientOptions, "url" | "token">
  private readonly fetcher: McpFetch
  private nextId = 1
  private sessionId?: string
  private initialized?: Promise<void>

  constructor(options: McpClientOptions) {
    this.options = options
    this.fetcher = options.fetch ?? (typeof fetch === "function" ? fetch.bind(globalThis) : (() => Promise.reject(new McpClientError("MCP fetch is unavailable."))))
    if (!options.url.trim() || !options.token.trim()) throw new McpClientError("MCP provider configuration is incomplete.", { retryable: false })
  }

  async callTool(name: string, argumentsValue: Record<string, unknown>): Promise<unknown> {
    await this.initialize()
    const response = await this.post({
      jsonrpc: "2.0",
      id: this.nextId++,
      method: "tools/call",
      params: { name, arguments: argumentsValue },
    })
    const payload = response as Record<string, unknown> | undefined
    if (!payload) throw new McpClientError("MCP returned an empty tool response.")
    if (payload.error) throw new McpClientError("MCP tool call failed.", { retryable: false })
    if (payload.isError === true) throw new McpClientError("MCP tool call failed.", { retryable: false })
    return payload
  }

  private async initialize(): Promise<void> {
    if (!this.initialized) {
      this.initialized = (async () => {
        await this.post({
          jsonrpc: "2.0",
          id: this.nextId++,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: this.options.clientName ?? "aivoya-leads-verification", version: this.options.clientVersion ?? "1.0" },
          },
        })
        await this.post({ jsonrpc: "2.0", method: "notifications/initialized" })
      })().catch((error) => {
        this.initialized = undefined
        throw error
      })
    }
    return this.initialized
  }

  private async post(body: Record<string, unknown>): Promise<unknown> {
    const headers = new Headers({
      Authorization: `Bearer ${this.options.token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    })
    if (this.sessionId) headers.set("mcp-session-id", this.sessionId)
    let response: Response
    try {
      response = await this.fetcher(this.options.url, { method: "POST", headers, body: JSON.stringify(body) })
    } catch {
      throw new McpClientError("MCP provider is unavailable.")
    }
    const sessionId = response.headers.get("mcp-session-id")
    if (sessionId) this.sessionId = sessionId
    const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") ?? undefined
    const text = await response.text().catch(() => "")
    if (!response.ok) {
      throw new McpClientError(`MCP provider returned HTTP ${response.status}.`, { statusCode: response.status, requestId, retryable: response.status === 408 || response.status === 429 || response.status >= 500 })
    }
    if (!text.trim()) return undefined
    const parsed = parseMcpResponse(text, response.headers.get("content-type") ?? "")
    if (parsed === undefined) throw new McpClientError("MCP returned an unreadable response.", { requestId, retryable: false })
    const record = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined
    if (record?.error) throw new McpClientError("MCP returned a JSON-RPC error.", { requestId, retryable: false })
    return parsed
  }
}

export function createMcpStreamableHttpClient(options: McpClientOptions): McpStreamableHttpClient {
  return new McpStreamableHttpClient(options)
}
