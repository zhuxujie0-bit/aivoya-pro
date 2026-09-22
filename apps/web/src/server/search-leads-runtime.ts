import {
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
  type SearchLeadsRepositoryFactory,
  type SearchLeadsFetch,
  type SearchLeadsServerEnv,
} from "./search-leads-api"
import { createHash, randomUUID } from "node:crypto"
import { ImportBatchStore } from "@aivoya/database"
import { LeadImportCommitRequestSchema, LeadImportPreviewRequestSchema } from "@aivoya/contracts"
import type { ImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-repository"
import { createPrismaImportYetiCompanyProfileRepositoryFactory } from "./importyeti-company-profile-prisma-repository"
import { createPrismaSearchLeadsRepositoryFactory } from "./search-leads-prisma-repository"
import { createDevelopmentActorResolver, type ActorResolver, type DevelopmentActorEnv } from "./request-actor"
import { createMarketSearchStrategyRepository, type MarketSearchStrategyRepository } from "./market-search-strategy-prisma-repository"
import { prisma } from "./db"
import { AuthRequiredError } from "./request-actor.js"

export interface SearchLeadsRuntimeOptions {
  env?: SearchLeadsServerEnv & DevelopmentActorEnv
  fetch?: SearchLeadsFetch
  now?: () => string
  actorResolver?: ActorResolver
  repositoryFactory?: SearchLeadsRepositoryFactory
  importYetiProfileRepositoryFactory?: ImportYetiCompanyProfileRepositoryFactory
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
}

export interface SearchLeadsRuntime {
  handle(request: Request): Promise<Response>
}

const SEARCH_LEADS_API_PREFIXES = [
  "/api/v1/search-jobs",
  "/api/v1/search-contacts",
  "/api/v1/leads",
  "/api/v1/provider-usage",
  "/api/v1/provider-credits",
  "/api/v1/companies",
]

export function isSearchLeadsApiPath(pathname: string): boolean {
  return SEARCH_LEADS_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

export function createSearchLeadsRuntime(options: SearchLeadsRuntimeOptions = {}): SearchLeadsRuntime {
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver({
    NODE_ENV: "development",
    DEVELOPMENT_TENANT_ID: "default",
    DEVELOPMENT_USER_ID: "development-user",
    DEVELOPMENT_USER_ROLE: "sales",
    ...options.env,
  })
  // Search results must survive a web-server restart so another workspace can
  // reuse the provider result set. Tests can still inject the in-memory factory.
  const repositoryFactory = options.repositoryFactory ?? createPrismaSearchLeadsRepositoryFactory(prisma)
  const importYetiProfileRepositoryFactory = options.importYetiProfileRepositoryFactory
    ?? createPrismaImportYetiCompanyProfileRepositoryFactory(prisma)
  const marketSearchStrategyRepository = options.marketSearchStrategyRepository ?? createMarketSearchStrategyRepository(prisma)
  // 桌面「导入 Aivoya」的 preview/commit：这套 web 直连 DB 的运行时里 search-leads-api 没实现它们，
  // 直接复用 packages/database 的 ImportBatchStore（与 NestJS apps/api 同一套逻辑）落库。
  const importBatchStore = new ImportBatchStore()

  return {
    async handle(request) {
      const url = new URL(request.url)
      const path = url.pathname
      if (request.method === "POST" && isLeadImportWritePath(path)) {
        return handleLeadImportWrite(request, path, actorResolver, importBatchStore, repositoryFactory)
      }
      try {
        const actor = await actorResolver.resolve(request)
        const repository = repositoryFactory.forTenant(actor.tenantId)
        const importYetiProfileRepository = importYetiProfileRepositoryFactory.forTenant(actor.tenantId)
        return handleSearchLeadsApiRequest(request, createSearchLeadsServerContext({
          actor,
          env: options.env,
          fetch: options.fetch,
          now: options.now,
          repository,
          importYetiProfileRepository,
          marketSearchStrategyRepository,
        }))
      } catch (error) {
        /*
          认证失败必须和服务故障分开回。

          这个 catch 原先不分青红皂白，把 actorResolver 抛出的 AuthRequiredError 也裹成了
          500「客户搜索服务暂时不可用」——于是"你的登录过期了"被说成了"系统挂了"。
          用户据此会去刷新、重试、甚至报障，唯独不会去重新登录；而前端也无从区分该跳登录页
          还是该提示稍后再试。实测该路由族（/leads、/leads/page、/leads/summary）未认证时
          全部返回 500，而 canonical 的 /api/v1/products 同样情况返回的是 401。
        */
        if (error instanceof AuthRequiredError) {
          return new Response(JSON.stringify({
            ok: false,
            error: { code: "unauthorized", message: "登录状态已失效，请重新登录。" },
          }), {
            status: 401,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          })
        }
        return new Response(JSON.stringify({
          ok: false,
          error: {
            code: "unavailable",
            message: "客户搜索服务暂时不可用，请稍后重试。",
          },
        }), {
          status: 500,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
    },
  }
}

const LEAD_IMPORT_COMMIT_RE = /^\/api\/v1\/leads\/imports\/([^/]+)\/commit$/

function isLeadImportWritePath(path: string): boolean {
  return path === "/api/v1/leads/imports/preview" || LEAD_IMPORT_COMMIT_RE.test(path)
}

// preview / commit：直连 DB（ImportBatchStore 内部走 withTenantTransaction，RLS 按租户隔离）。
async function handleLeadImportWrite(
  request: Request,
  path: string,
  actorResolver: ActorResolver,
  store: ImportBatchStore,
  repositoryFactory: SearchLeadsRepositoryFactory,
): Promise<Response> {
  let actor: Awaited<ReturnType<ActorResolver["resolve"]>>
  try {
    actor = await actorResolver.resolve(request)
  } catch {
    return jsonResponse({ ok: false, error: { code: "unauthorized", message: "请先登录后再导入。" } }, 401)
  }
  const context = { tenantId: actor.tenantId, actorId: actor.userId, requestId: randomUUID() }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ ok: false, error: { code: "validation_failed", message: "请求体不是合法 JSON。" } }, 400)
  }
  try {
    if (path.endsWith("/preview")) {
      const parsed = LeadImportPreviewRequestSchema.safeParse(body)
      if (!parsed.success) return jsonResponse({ ok: false, error: { code: "validation_failed", message: "导入预览请求格式不正确。" } }, 400)
      const result = await store.createPreview(context, { ...parsed.data, requestHash: canonicalHash(parsed.data) })
      return jsonResponse(result, 201)
    }
    const batchId = LEAD_IMPORT_COMMIT_RE.exec(path)?.[1] ?? ""
    const parsed = LeadImportCommitRequestSchema.safeParse(body)
    if (!parsed.success) return jsonResponse({ ok: false, error: { code: "validation_failed", message: "导入提交请求格式不正确。" } }, 400)
    const resolutions = parsed.data.resolutions.reduce<Record<string, Array<{ field: (typeof parsed.data.resolutions)[number]["field"]; resolution: (typeof parsed.data.resolutions)[number]["resolution"] }>>>(
      (grouped, { candidateId, field, resolution }) => {
        (grouped[candidateId] ??= []).push({ field, resolution })
        return grouped
      },
      {},
    )
    const result = await store.commit(context, batchId, resolutions)
    // 导入即归属：把提交成功的线索直接建 CLAIMED 关系进「我的客户」。
    // 用 activateLeadRelation 而非 claimLead——后者要求 squareStatus="LISTED"，
    // 而导入建的 lead 不设该字段，会抛 LeadNotListedError；这里直接建关系，无此前置。
    const now = new Date().toISOString()
    const repository = repositoryFactory.forTenant(context.tenantId)
    await Promise.all(
      result.items
        .flatMap((item) => (item.leadId ? [item.leadId] : []))
        .map((leadId) => repository.activateLeadRelation(leadId, context.actorId, "CLAIMED", now).catch((error) => {
          console.warn(`[lead-import] 自动认领失败 lead=${leadId}:`, error instanceof Error ? error.message : error)
          return null
        })),
    )
    return jsonResponse(result, 201)
  } catch (error) {
    return mapLeadImportError(error)
  }
}

function mapLeadImportError(error: unknown): Response {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : ""
  if (code === "IMPORT_BATCH_NOT_FOUND" || code === "IMPORT_BATCH_EXPIRED") {
    return jsonResponse({ ok: false, error: { code: "not_found", message: "导入批次不存在或已过期，请重新预览。" } }, 404)
  }
  if (code === "IMPORT_BATCH_PAYLOAD_MISMATCH") {
    return jsonResponse({ ok: false, error: { code: "conflict", message: "该批次内容已变化，请重新预览。" } }, 409)
  }
  console.error("[lead-import] preview/commit failed:", error instanceof Error ? error.stack ?? error.message : error)
  return jsonResponse({ ok: false, error: { code: "unavailable", message: "导入服务暂时不可用，请稍后重试。" } }, 500)
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}

function canonicalHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex")
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`
}
