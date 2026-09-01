import type { ProviderErrorCategory } from "../lib/buyer-intelligence/contracts"
import type { SearchLeadsServerEnv, VerificationStatus } from "./search-leads-api"
import { McpClientError, McpStreamableHttpClient, type McpFetch } from "./mcp-streamable-http-client"

export interface EmailVerificationInput { leadId: string; email: string }
export interface EmailVerificationOutcome { leadId: string; email: string; status: VerificationStatus; providerStatus?: string }

export class VerificationProviderError extends Error {
  readonly providerId: string
  readonly category: ProviderErrorCategory
  readonly retryable: boolean
  readonly statusCode?: number
  readonly requestId?: string

  constructor(input: { providerId: string; category: ProviderErrorCategory; message: string; retryable: boolean; statusCode?: number; requestId?: string }) {
    super(input.message)
    this.name = "VerificationProviderError"
    this.providerId = input.providerId
    this.category = input.category
    this.retryable = input.retryable
    this.statusCode = input.statusCode
    this.requestId = input.requestId
  }
}

export interface EmailBatchResult { outcomes: EmailVerificationOutcome[]; errors: VerificationProviderError[] }

export interface EverifyProviderOptions {
  url?: string
  token?: string
  fetch?: McpFetch
  env?: Pick<SearchLeadsServerEnv, "EMAIL_VERIFY_MCP_URL" | "EMAIL_VERIFY_MCP_TOKEN">
}

export function createEverifyProvider(options: EverifyProviderOptions) {
  const url = (options.url ?? options.env?.EMAIL_VERIFY_MCP_URL ?? "").trim()
  const token = (options.token ?? options.env?.EMAIL_VERIFY_MCP_TOKEN ?? "").trim()
  const makeError = (message: string, category: ProviderErrorCategory = "missing_config", retryable = false) => new VerificationProviderError({ providerId: "everify", category, message, retryable })
  if (!url || !token) {
    return { async verifyBatch(): Promise<EmailBatchResult> { throw makeError("Email verification provider is not configured.") } }
  }
  const client = new McpStreamableHttpClient({ url, token, fetch: options.fetch })
  return {
    async verifyBatch(inputs: EmailVerificationInput[]): Promise<EmailBatchResult> {
      const outcomes: EmailVerificationOutcome[] = []
      const errors: VerificationProviderError[] = []
      for (let offset = 0; offset < inputs.length; offset += 20) {
        const chunk = inputs.slice(offset, offset + 20)
        try {
          const payload = await client.callTool("verify_emails_batch", { emails: chunk.map((item) => item.email) })
          const records = extractRecords(payload)
          const byEmail = new Map<string, Record<string, unknown>>()
          for (const record of records) {
            const email = stringValue(record, ["email", "input", "address"]).toLowerCase()
            if (email) byEmail.set(email, record)
          }
          for (const item of chunk) {
            const record = byEmail.get(item.email.toLowerCase())
            const raw = stringValue(record ?? {}, ["final_status", "finalStatus", "status"]).toUpperCase()
            outcomes.push({ leadId: item.leadId, email: item.email, status: emailStatus(raw), ...(raw ? { providerStatus: raw } : {}) })
          }
        } catch (error) {
          errors.push(asProviderError(error, "everify"))
        }
      }
      return { outcomes, errors }
    },
  }
}

export function emailStatus(value: string): VerificationStatus {
  if (value === "DELIVERABLE") return "verified"
  if (value === "UNDELIVERABLE" || value === "DISPOSABLE") return "undeliverable"
  if (value === "CATCH_ALL" || value === "RISKY" || value === "UNKNOWN") return "risky"
  return "unknown"
}

function extractRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(extractRecords)
  if (!value || typeof value !== "object") return []
  const record = value as Record<string, unknown>
  for (const key of ["results", "records", "items", "data", "verifications"]) {
    if (record[key] !== undefined) {
      const nested = extractRecords(record[key])
      if (nested.length) return nested
    }
  }
  return [record]
}

function stringValue(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) if (typeof record[key] === "string" && record[key].trim()) return record[key].trim()
  return ""
}

function asProviderError(error: unknown, providerId: string): VerificationProviderError {
  if (error instanceof VerificationProviderError) return error
  if (error instanceof McpClientError) {
    const status = error.statusCode
    const category: ProviderErrorCategory = status === 401 ? "authentication_failed"
      : status === 403 ? "authorization_failed"
        : status === 429 ? "rate_limited"
          : status && status >= 500 ? "provider_unavailable" : "unknown_provider_error"
    return new VerificationProviderError({ providerId, category, message: "Email verification provider failed.", retryable: error.retryable, statusCode: status, requestId: error.requestId })
  }
  return new VerificationProviderError({ providerId, category: "unknown_provider_error", message: "Email verification provider failed.", retryable: true })
}
