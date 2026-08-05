import type { EmailApiResponse, EmailClientConfig } from "./email/client"
import {
  FILTER_LOG_INVALID_RESPONSE_MESSAGE,
  PUBLIC_FILTERED_EMAIL_CATEGORIES,
  projectFilteredEmailPage,
  projectPendingRestoreEnvelope,
  projectSafeFilterLogError,
  type PublicFilteredEmailItem,
} from "./filter-log-contract"

const CONNECTION_FAILURE = Symbol("filter-log-connection-failure")
const CONNECTION_FAILURE_MESSAGE = "无法连接邮件服务，请确认服务正在运行后重试。"

export const FILTERED_EMAIL_CATEGORIES = PUBLIC_FILTERED_EMAIL_CATEGORIES

export type FilteredEmailCategory = typeof FILTERED_EMAIL_CATEGORIES[number]

export type FilteredEmailItemDto = PublicFilteredEmailItem

export interface FilteredEmailPageDto extends Record<string, unknown> {
  items: FilteredEmailItemDto[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export async function listFilteredEmail(
  input: {
    category?: FilteredEmailCategory
    query?: string
    page?: number
    pageSize?: number
  } = {},
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<FilteredEmailPageDto>> {
  const query = new URLSearchParams()
  if (input.category) query.set("category", input.category)
  if (input.query) query.set("q", input.query)
  if (input.page !== undefined) query.set("page", String(input.page))
  if (input.pageSize !== undefined) query.set("pageSize", String(input.pageSize))
  const suffix = query.size ? `?${query.toString()}` : ""
  const response = await request(
    `/api/v1/email-classifications/filtered${suffix}`,
    { method: "GET" },
    config,
  )
  if (response === CONNECTION_FAILURE) {
    return { ok: false, error: { message: CONNECTION_FAILURE_MESSAGE } } as EmailApiResponse<FilteredEmailPageDto>
  }
  const page = projectFilteredEmailPage(response, true)
  if (page) return { ok: true, ...page }
  const error = projectSafeFilterLogError(response)
  if (error) return error as EmailApiResponse<FilteredEmailPageDto>
  return {
    ok: false,
    error: { message: FILTER_LOG_INVALID_RESPONSE_MESSAGE },
  } as EmailApiResponse<FilteredEmailPageDto>
}

export async function restoreFilteredEmail(
  ingestId: string,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{
  restore: {
    ingestId: string
    state: "restore_pending"
  }
}>> {
  const response = await request(`/api/v1/email-classifications/${encodeURIComponent(ingestId)}/restore`, {
    method: "POST",
  }, config)
  if (response === CONNECTION_FAILURE) {
    return { ok: false, error: { message: CONNECTION_FAILURE_MESSAGE } } as EmailApiResponse<{
      restore: { ingestId: string; state: "restore_pending" }
    }>
  }
  const restore = projectPendingRestoreEnvelope(response)
  if (restore) return { ok: true, restore }
  const error = projectSafeFilterLogError(response)
  if (error) return error as EmailApiResponse<{
    restore: { ingestId: string; state: "restore_pending" }
  }>
  return {
    ok: false,
    error: { message: FILTER_LOG_INVALID_RESPONSE_MESSAGE },
  } as EmailApiResponse<{ restore: { ingestId: string; state: "restore_pending" } }>
}

async function request(
  path: string,
  init: RequestInit,
  config: EmailClientConfig,
): Promise<unknown> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = (config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, init)
    return await response.json() as unknown
  } catch {
    return CONNECTION_FAILURE
  }
}
