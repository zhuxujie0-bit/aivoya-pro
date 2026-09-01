import type { ProviderErrorCategory } from "../lib/buyer-intelligence/contracts"
import type { SearchLeadsServerEnv, VerificationStatus } from "./search-leads-api"
import { McpClientError, McpStreamableHttpClient, type McpFetch } from "./mcp-streamable-http-client"
import { VerificationProviderError } from "./everify-provider"

export interface PhoneVerificationInput { leadId: string; phone: string }
export interface PhoneVerificationOutcome { leadId: string; phone: string; status: VerificationStatus; region?: string; numberType?: string }
export interface PhoneBatchResult { outcomes: PhoneVerificationOutcome[]; errors: VerificationProviderError[] }

export interface PverifyProviderOptions {
  url?: string
  token?: string
  fetch?: McpFetch
  defaultRegion?: string
  env?: Pick<SearchLeadsServerEnv, "PHONE_VERIFY_MCP_URL" | "PHONE_VERIFY_MCP_TOKEN">
}

export function createPverifyProvider(options: PverifyProviderOptions) {
  const url = (options.url ?? options.env?.PHONE_VERIFY_MCP_URL ?? "").trim()
  const token = (options.token ?? options.env?.PHONE_VERIFY_MCP_TOKEN ?? "").trim()
  if (!url || !token) {
    return { async verifyBatch(): Promise<PhoneBatchResult> { throw new VerificationProviderError({ providerId: "pverify", category: "missing_config", message: "Phone verification provider is not configured.", retryable: false }) } }
  }
  const client = new McpStreamableHttpClient({ url, token, fetch: options.fetch })
  return {
    async verifyBatch(inputs: PhoneVerificationInput[]): Promise<PhoneBatchResult> {
      const outcomes: PhoneVerificationOutcome[] = []
      const errors: VerificationProviderError[] = []
      // The service handles the lead request limit; keep each MCP request bounded for the offline validator.
      for (let offset = 0; offset < inputs.length; offset += 2000) {
        const chunk = inputs.slice(offset, offset + 2000)
        try {
          const payload = await client.callTool("batch_validate", {
            numbers: chunk.map((item) => item.phone),
            default_region: options.defaultRegion ?? "US",
          })
          const records = extractRecords(payload)
          const byNumber = new Map<string, Record<string, unknown>>()
          for (const record of records) {
            const number = stringValue(record, ["input", "number", "raw", "phone"])
            if (number) byNumber.set(normalizePhone(number), record)
          }
          for (const item of chunk) {
            const record = byNumber.get(normalizePhone(item.phone))
            const valid = record?.valid
            const status: VerificationStatus = valid === true ? "verified" : valid === false ? "undeliverable" : "unknown"
            outcomes.push({
              leadId: item.leadId,
              phone: item.phone,
              status,
              ...(stringValue(record ?? {}, ["region", "country"]) ? { region: stringValue(record ?? {}, ["region", "country"]) } : {}),
              ...(stringValue(record ?? {}, ["type", "number_type"]) ? { numberType: stringValue(record ?? {}, ["type", "number_type"]) } : {}),
            })
          }
        } catch (error) {
          errors.push(asProviderError(error))
        }
      }
      return { outcomes, errors }
    },
  }
}

function normalizePhone(value: string): string { return value.replace(/\D/g, "") }
function stringValue(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) if (typeof record[key] === "string" && record[key].trim()) return record[key].trim()
  return ""
}
function extractRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(extractRecords)
  if (!value || typeof value !== "object") return []
  const record = value as Record<string, unknown>
  for (const key of ["results", "records", "items", "data"]) {
    if (record[key] !== undefined) {
      const nested = extractRecords(record[key])
      if (nested.length) return nested
    }
  }
  return [record]
}
function asProviderError(error: unknown): VerificationProviderError {
  if (error instanceof VerificationProviderError) return error
  if (error instanceof McpClientError) {
    const status = error.statusCode
    const category: ProviderErrorCategory = status === 401 ? "authentication_failed"
      : status === 403 ? "authorization_failed"
        : status === 429 ? "rate_limited"
          : status && status >= 500 ? "provider_unavailable" : "unknown_provider_error"
    return new VerificationProviderError({ providerId: "pverify", category, message: "Phone verification provider failed.", retryable: error.retryable, statusCode: status, requestId: error.requestId })
  }
  return new VerificationProviderError({ providerId: "pverify", category: "unknown_provider_error", message: "Phone verification provider failed.", retryable: true })
}
