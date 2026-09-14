import type { CustomerGroupSummary } from "../../server/customer-groups/customer-groups-api"

export interface GroupsClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
}

export type GroupsApiResponse<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: { code?: string; message: string } }

export type { CustomerGroupSummary }

export function listCustomerGroups(config: GroupsClientConfig = {}) {
  return request<{ groups: CustomerGroupSummary[] }>(
    "/api/v1/customer-groups",
    { method: "GET" },
    config,
  )
}

export function createCustomerGroup(name: string, config: GroupsClientConfig = {}) {
  return request<{ group: CustomerGroupSummary }>(
    "/api/v1/customer-groups",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
    config,
  )
}

export function addLeadsToGroup(groupId: string, leadIds: string[], config: GroupsClientConfig = {}) {
  return request<{ group: CustomerGroupSummary }>(
    `/api/v1/customer-groups/${encodeURIComponent(groupId)}/members`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadIds }),
    },
    config,
  )
}

export function removeLeadFromGroup(groupId: string, leadId: string, config: GroupsClientConfig = {}) {
  return request<{ group: CustomerGroupSummary }>(
    `/api/v1/customer-groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(leadId)}`,
    { method: "DELETE" },
    config,
  )
}

async function request<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: GroupsClientConfig,
): Promise<GroupsApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = config.apiBaseUrl?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, init)
    return await response.json() as GroupsApiResponse<T>
  } catch {
    return {
      ok: false,
      error: { message: "无法连接客户分组服务，请确认服务正在运行后重试。" },
    }
  }
}
