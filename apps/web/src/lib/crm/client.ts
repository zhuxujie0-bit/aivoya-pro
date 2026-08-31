import type {
  Customer360Dto,
  QuoteTaskDto,
  WorkspaceMemberDto,
  WorkspaceMemberRole,
} from "../../server/crm/crm-api"

export interface CrmClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
}

export type CrmApiResponse<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: { code?: string; message: string } }

export function getCustomer360(leadId: string, config: CrmClientConfig = {}) {
  return request<{ customer360: Customer360Dto }>(
    `/api/v1/leads/${encodeURIComponent(leadId)}/customer-360`,
    { method: "GET" },
    config,
  )
}

export function listWorkspaceMembers(config: CrmClientConfig = {}) {
  return request<{ members: WorkspaceMemberDto[] }>(
    "/api/v1/workspace-members",
    { method: "GET" },
    config,
  )
}

export function createWorkspaceMember(
  input: { email: string; displayName: string; role?: WorkspaceMemberRole; userId?: string | null },
  config: CrmClientConfig = {},
) {
  return request<{ member: WorkspaceMemberDto }>(
    "/api/v1/workspace-members",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    config,
  )
}

export function createQuoteTask(
  input: {
    leadId: string
    ownerMemberId?: string
    sourceConversationId?: string
    requestedProducts: string[]
    dueAt?: string
    notes?: string
    idempotencyKey: string
  },
  config: CrmClientConfig = {},
) {
  const { leadId, idempotencyKey, ...body } = input
  return request<{ quoteTask: QuoteTaskDto }>(
    `/api/v1/leads/${encodeURIComponent(leadId)}/quote-tasks`,
    mutation("POST", idempotencyKey, body),
    config,
  )
}

export function assignLeadOwner(
  input: {
    leadId: string
    ownerMemberId: string
    reason?: string
    idempotencyKey: string
  },
  config: CrmClientConfig = {},
) {
  const { leadId, idempotencyKey, ...body } = input
  return request<{
    assignment: {
      leadId: string
      owner: WorkspaceMemberDto
      assignmentId: string | null
    }
  }>(
    `/api/v1/leads/${encodeURIComponent(leadId)}/owner`,
    mutation("PUT", idempotencyKey, body),
    config,
  )
}

export function rescoreLead(
  input: { leadId: string; idempotencyKey: string },
  config: CrmClientConfig = {},
) {
  return request<{ scoreJob: { leadId: string; jobId: string; status: string } }>(
    `/api/v1/leads/${encodeURIComponent(input.leadId)}/rescore`,
    mutation("POST", input.idempotencyKey),
    config,
  )
}

function mutation(method: string, idempotencyKey: string, body?: unknown): RequestInit {
  return {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      "Idempotency-Key": idempotencyKey,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
}

async function request<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: CrmClientConfig,
): Promise<CrmApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = config.apiBaseUrl?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, init)
    return await response.json() as CrmApiResponse<T>
  } catch {
    return {
      ok: false,
      error: { message: "无法连接客户管理服务，请确认服务正在运行后重试。" },
    }
  }
}
