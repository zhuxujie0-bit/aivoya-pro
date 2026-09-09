import { markLocalError } from '@/i18n/local-error'

export interface LinkedInClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
}

export type LinkedInApiResponse<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: { category?: string; message: string } }

export interface LinkedInStatusDto {
  configured: boolean
  health: "connected" | "challenge_required" | "offline" | "error" | "not_configured"
  email?: string
  sentToday?: number
  dailyLimit?: number
  sidecar: "up" | "down"
  message?: string
}

export function getLinkedInStatus(
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ status: LinkedInStatusDto }>> {
  return request("/api/v1/linkedin/status", { method: "GET" }, config)
}

export function testLinkedInAccount(
  input: { email: string; password: string },
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<Record<string, never>>> {
  return request("/api/v1/linkedin/account/test", { method: "POST", body: JSON.stringify(input) }, config)
}

export function saveLinkedInAccount(
  input: { email: string; password: string; dailyLimit?: number },
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ account: { id: string; email: string; dailyLimit: number } }>> {
  return request("/api/v1/linkedin/account", { method: "POST", body: JSON.stringify(input) }, config)
}

export function disconnectLinkedInAccount(
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<Record<string, never>>> {
  return request("/api/v1/linkedin/account", { method: "DELETE" }, config)
}

export function enrichLinkedInContact(
  input: { linkedinUrl: string },
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ profile: unknown; contact: unknown }>> {
  return request("/api/v1/linkedin/enrich-contact", { method: "POST", body: JSON.stringify(input) }, config)
}

export function searchLinkedInPeople(
  input: { keywords: string; limit?: number },
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ results: Array<{ publicId: string; fullName: string; headline: string; profileUrl: string }> }>> {
  return request("/api/v1/linkedin/search", { method: "POST", body: JSON.stringify(input) }, config)
}

export function saveLinkedInPerson(
  input: { publicId: string; fullName: string; headline: string; profileUrl: string; companyName?: string },
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ leadId: string; contactId: string; companyId: string; duplicate: boolean }>> {
  return request("/api/v1/linkedin/search/save", { method: "POST", body: JSON.stringify(input) }, config)
}

export function createLinkedInOutreach(
  input: { contactName: string; profileRef: string; kind: "invite" | "message"; text: string },
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ outreach: { id: string; status: string } }>> {
  return request("/api/v1/linkedin/outreach", { method: "POST", body: JSON.stringify(input) }, config)
}

export interface LinkedInOutreachItemDto {
  id: string
  conversationId: string
  contactName: string
  profileRef: string
  kind: "invite" | "message"
  text: string
  status: "pending-approval" | "sent" | "rejected"
  createdAt: string
  sentAt?: string
}

export function listLinkedInOutreach(
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ items: LinkedInOutreachItemDto[] }>> {
  return request("/api/v1/linkedin/outreach", { method: "GET" }, config)
}

export function approveLinkedInOutreach(
  id: string,
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<{ outreach: LinkedInOutreachItemDto }>> {
  return request(`/api/v1/linkedin/outreach/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify({}) }, config)
}

export function rejectLinkedInOutreach(
  id: string,
  config: LinkedInClientConfig = {},
): Promise<LinkedInApiResponse<Record<string, never>>> {
  return request(`/api/v1/linkedin/outreach/${encodeURIComponent(id)}/reject`, { method: "POST", body: JSON.stringify({}) }, config)
}

async function request<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: LinkedInClientConfig,
): Promise<LinkedInApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = (config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    })
    return await response.json() as LinkedInApiResponse<T>
  } catch {
    return { ok: false, error: markLocalError({ message: "无法连接 LinkedIn 服务，请确认服务正在运行后重试。" }, { key: 'settings.linkedin.serviceUnavailable' }) }
  }
}
