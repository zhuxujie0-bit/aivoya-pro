/// <reference types="vitest/config" />
import path from "path"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { cloudflareRocketLoaderOptOut } from './cloudflare-rocket-loader-opt-out'
import { createBuyerIntelligenceRuntime } from "./src/server/buyer-intelligence-runtime"
import { createCampaignRuntime, isCampaignApiPath } from "./src/server/campaign-runtime"
import { createCampaignRepository } from "./src/server/campaign-prisma-repository"
import { createCampaignWorkerRuntime, type CampaignWorkerRuntime } from "./src/server/campaign-send-worker"
import { createCampaignEmailQueueWorker } from "./src/server/campaign-email-queue-worker"
import { createCrmRuntime, isCrmRuntimePath } from "./src/server/crm/crm-runtime"
import { createCustomerGroupsRuntime, isCustomerGroupsRuntimePath } from "./src/server/customer-groups/customer-groups-runtime"
import { createEmailRuntime, isEmailApiPath, type EmailRuntime, type EmailRuntimeEnv } from "./src/server/email-runtime"
import { createEmailServerContext, sendCampaignEmail, type EmailServerContext } from "./src/server/email-api"
import { resolveEmailCredentialKey } from "./src/server/email-service"
import { createPrismaInboundEmailRepository } from "./src/server/inbound-email-prisma-repository"
import { createPrismaEmailRepository } from "./src/server/email-prisma-repository"
import { configuredWebDatabaseUrlFromEnvironment, createPrismaClient } from "./src/server/db"
import {
  cleanupStagedConversationReply,
  ConversationReplyMultipartError,
  registerStagedConversationReply,
  stageConversationReplyMultipart,
} from "./src/server/conversation-reply-multipart"
import {
  createSearchLeadsRuntime,
  isSearchLeadsApiPath,
  type SearchLeadsRuntimeOptions,
} from "./src/server/search-leads-runtime"
import { createPrismaSearchLeadsRepositoryFactory } from "./src/server/search-leads-prisma-repository"
import { createPrismaImportYetiCompanyProfileRepositoryFactory } from "./src/server/importyeti-company-profile-prisma-repository"
import {
  type SearchLeadsRepositoryFactory,
} from "./src/server/search-leads-api"
import type { ImportYetiCompanyProfileRepositoryFactory } from "./src/server/importyeti-company-profile-repository"
import { createLinkedInRuntime, isLinkedInApiPath } from "./src/server/linkedin-runtime"
import { createPrismaLinkedInRepository } from "./src/server/linkedin-prisma-repository"
import { createMediaRuntime, isMediaApiPath } from "./src/server/aivo-media-runtime"
import { createPrismaMediaRepository } from "./src/server/aivo-media-prisma-repository"
import { createProductAnalysisRuntime, isProductAnalysisApiPath } from "./src/server/product-analysis-runtime"
import { createProductProfileImagesRuntime, isProductProfileImagesApiPath } from "./src/server/product-profile-images-runtime"
import { createProductInsightsRuntime, isProductInsightsApiPath } from "./src/server/product-insights-runtime"
import { createCampaignContentRuntime, isCampaignContentApiPath } from "./src/server/campaign-content-runtime"
import { outboundFetch } from "./src/server/openai-outbound-fetch"
import { createGrowthRunRuntime, isGrowthRunApiPath } from "./src/server/growth-run-runtime"
import { createCanonicalGrowthRunQuota } from "./src/server/growth-run-quota"
import {
  createGrowthSuggestionsRuntime,
  isGrowthSuggestionsApiPath,
} from "./src/server/growth-suggestions-runtime"
import { createWebsiteBackfillRuntime, isWebsiteBackfillApiPath } from "./src/server/website-backfill-runtime"
import { createDesktopLeadSyncRuntime, isDesktopLeadSyncApiPath, startDesktopLeadSyncPoll } from "./src/server/desktop-lead-sync-runtime"
import { createDigitalHumanRuntime, isDigitalHumanApiPath } from "./src/server/digital-human-runtime"
import { createSettingsRuntime, isSettingsApiPath } from "./src/server/settings-runtime"
import { createComposerAssetsRuntime, isComposerAssetsApiPath } from "./src/server/composer-assets-runtime"
import { createDashboardAnalyticsRuntime, isDashboardAnalyticsApiPath } from "./src/server/dashboard-analytics-runtime"
import { createAnalyticsRuntime, isAnalyticsApiPath } from "./src/server/analytics-runtime"
import { createAutonomousReplyRunsRuntime, isAutonomousReplyRunsApiPath } from "./src/server/autonomous-reply-runs-runtime"
import {
  AuthRequiredError,
  createAuthenticatedActorResolver,
  createDevelopmentActorResolver,
  type ActorResolver,
} from "./src/server/request-actor"
import { assertWhatsAppApiServeConfiguration, parseWhatsAppHeartbeatConfiguration } from "./src/server/whatsapp-worker-entry"

const REPO_ROOT = path.resolve(__dirname, "../..")

const DEFAULT_AUTH_API_BASE_URL = "http://127.0.0.1:3355"
const BUYER_INTELLIGENCE_API_PREFIX = "/api/v1/buyer-intelligence"
const MAX_JSON_REQUEST_BODY_BYTES = 1024 * 1024
const MAX_MULTIPART_REQUEST_BODY_BYTES = 64 * 1024 * 1024
// 遗留产品分析上传走 base64 JSON：60MiB 文件约为 80MiB base64，
// 再保留 4MiB 给 JSON 字段与元数据。canonical 上传仍走对象存储分片。
const MAX_PRODUCT_ANALYSIS_BODY_BYTES = 84 * 1024 * 1024

interface ApiRuntime { handle(request: Request): Promise<Response> }

export function selectApiRuntime(pathname: string, runtimes: {
  buyerIntelligence: ApiRuntime
  email: ApiRuntime
  crm: ApiRuntime
  searchLeads: ApiRuntime
}): ApiRuntime | undefined {
  return pathname.startsWith(BUYER_INTELLIGENCE_API_PREFIX)
    ? runtimes.buyerIntelligence
    : isEmailApiPath(pathname)
      ? runtimes.email
      : isCrmRuntimePath(pathname)
        ? runtimes.crm
        : isSearchLeadsApiPath(pathname)
          ? runtimes.searchLeads
          : undefined
}

/**
 * Routes that carry no actor concept of their own — they hardcode
 * `TENANT_ID = "default"` and never read the session — so anyone could trigger
 * image/text generation, write LinkedIn credentials, or push a 24MB upload.
 * Requiring a session at the dispatch layer closes that without rewriting five
 * runtimes.
 *
 * Deliberately a protect-list rather than deny-by-default: inbound email
 * webhooks and the open-tracking pixel are legitimately anonymous, and blanket
 * denial would break mail ingestion. Once each route carries its own permission
 * key this can invert to deny-by-default plus a public allow-list.
 */
export function requiresAuthenticatedSession(pathname: string): boolean {
  return isMediaApiPath(pathname)
    || isLinkedInApiPath(pathname)
    || isProductAnalysisApiPath(pathname)
    || isProductProfileImagesApiPath(pathname)
    || isCampaignContentApiPath(pathname)
    || isGrowthRunApiPath(pathname)
    // Same class of hole, worse blast radius: website-backfill reads tenantId
    // from the request body and the prospeo routes burn paid enrichment
    // credits; desktop-leads/sync writes leads cross-database. Neither has a
    // frontend caller (the real desktop sync runs via the in-process poll,
    // which never passes through this middleware), so gating them breaks
    // nothing.
    || isWebsiteBackfillApiPath(pathname)
    || isDesktopLeadSyncApiPath(pathname)
    || isDashboardAnalyticsApiPath(pathname)
    || isAutonomousReplyRunsApiPath(pathname)
    || isDigitalHumanApiPath(pathname)
}

export class RequestBodyTooLargeError extends Error {
  constructor() {
    super("Request body too large")
    this.name = "RequestBodyTooLargeError"
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, REPO_ROOT, ""), ...process.env }
  const authProxy = createAuthProxyConfig(env)

  return {
    // 相对 base + 单文件内联：预览/下载场景在任意子路径（甚至无末尾斜杠）下都能加载，
    // JS/CSS 全部内联进 index.html，彻底消除静态资源 404 白屏风险。
    base: './',
    // cloudflareRocketLoaderOptOut 给 script 标签打 data-cfasync="false"，挡住 Cloudflare
    // Rocket Loader 改写 type="module"（那会让整个应用不执行、全站白屏）。
    // 它与 viteSingleFile 的先后由**钩子**决定而非数组顺序：singlefile 在 generateBundle
    // 内联 JS，这个插件在更早的 transformIndexHtml 只处理干净 HTML——详见该文件里的说明。
    plugins: [
      inspectAttr(),
      react(),
      viteSingleFile(),
      cloudflareRocketLoaderOptOut(),
      buyerIntelligenceApiPlugin(env, mode, command),
    ],
    server: {
      host: '127.0.0.1',
      port: 3344,
      strictPort: true,
      proxy: authProxy,
    },
    preview: {
      host: '127.0.0.1',
      port: 3344,
      strictPort: true,
      allowedHosts: ['aivoya.szyqai.com'],
      proxy: authProxy,
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    test: {
      // See vitest.setup.ts: works around Node's broken (without --localstorage-file)
      // globalThis.localStorage in jsdom-environment test files.
      setupFiles: [path.resolve(__dirname, "./vitest.setup.ts")],
    },
  }
});

export function createAuthProxyConfig(
  env: Record<string, string | undefined>,
): Record<string, { target: string }> {
  const target = env.AUTH_API_BASE_URL?.trim() || DEFAULT_AUTH_API_BASE_URL
  return {
    "/api/v1/auth": { target },
    "/api/v1/me": { target },
    "/api/v1/brand-profile": { target },
    // Canonical content-assets workflow + uploads live on the API (3355). The SPA calls them
    // with a relative /api/v1 base (see content-assets client), so proxy them here; leads/
    // campaigns keep an empty base and stay on the web embedded server.
    "/api/v1/content-assets": { target },
    "/api/v1/assets": { target },
    "/api/v1/asset-folders": { target },
    "/api/v1/uploads": { target },
    // Canonical find-customers agent-run enqueue/poll lives on the API (3355). The SPA /
    // growth-run worker bridge call it with a relative or 3355-absolute base; proxy the
    // relative path here so browser-originated calls reach the canonical DB.
    "/api/v1/agent-runs": { target },
    // Canonical team/members provisioning (create login accounts, grant per-function
    // permissions) lives on the API (3355). The web embedded server owns no /members
    // route, so proxy it through to the canonical RBAC tables.
    "/api/v1/members": { target },
    // Public invite preview/accept path (no session yet). Proxy to the API so the
    // AcceptInvite page can read an invite and set the session cookie on accept.
    "/api/v1/invites": { target },
    "/api/v1/products": { target },
    // Canonical product/content job status lives on the API (3355). The SPA uses a
    // relative /api/v1 base by default, so proxy job polling through to the API.
    "/api/v1/jobs": { target },
    // Operator console (system.admin) — cross-tenant billing admin lives on the API (3355).
    // The console calls /api/v1/admin/* with a relative base, so proxy it through.
    "/api/v1/admin": { target },
  }
}

export function createEmailRuntimeEnv(
  env: Record<string, string | undefined>,
  mode: string,
): EmailRuntimeEnv {
  const nodeEnv = mode === "production" ? "production" : env.NODE_ENV ?? "development"
  const heartbeat = parseWhatsAppHeartbeatConfiguration(env)
  return {
    EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY,
    APP_ENV: env.APP_ENV,
    OPENAI_API_KEY: env.OPENAI_API_KEY,
    OPENAI_MODEL: env.OPENAI_MODEL,
    OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    IMAP_SYNC_INTERVAL_SECONDS: env.IMAP_SYNC_INTERVAL_SECONDS,
    INBOX_AUTONOMOUS_REPLY: env.INBOX_AUTONOMOUS_REPLY,
    AGENT_POLICY_DIR: env.AGENT_POLICY_DIR,
    S3_ENDPOINT: env.S3_ENDPOINT,
    S3_REGION: env.S3_REGION,
    S3_BUCKET: env.S3_BUCKET,
    S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY,
    S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE,
    WHATSAPP_WORKER_HEARTBEAT_STALE_AFTER_MS: heartbeat.heartbeatStaleAfterMs,
    NODE_ENV: nodeEnv,
    DEVELOPMENT_TENANT_ID: env.DEVELOPMENT_TENANT_ID ?? (nodeEnv === "production" ? undefined : "default"),
    DEVELOPMENT_USER_ID: env.DEVELOPMENT_USER_ID ?? (nodeEnv === "production" ? undefined : "development-user"),
    DEVELOPMENT_USER_ROLE: env.DEVELOPMENT_USER_ROLE ?? (nodeEnv === "production" ? undefined : "sales"),
  }
}

export function mediaStorageDirFromEnvironment(
  env: Record<string, string | undefined>,
): string | undefined {
  return env.AIVO_MEDIA_STORAGE_DIR?.trim() || undefined
}

function buyerIntelligenceApiPlugin(
  env: Record<string, string | undefined>,
  mode: string,
  command: "serve" | "build" = "serve",
): Plugin {
  const buyerIntelligenceRuntime = createBuyerIntelligenceRuntime({
    env,
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
  })
  const emailEnv = createEmailRuntimeEnv(env, mode)
  const webDatabaseUrl = configuredWebDatabaseUrlFromEnvironment(env)
  if (!webDatabaseUrl) throw new Error("DATABASE_URL must be configured for PostgreSQL")
  const webPrismaClient = createPrismaClient(webDatabaseUrl)
  const searchLeadsRuntimeOptions = createSearchLeadsRuntimeOptions(env, mode)
  const searchLeadsRuntime = createSearchLeadsRuntime(searchLeadsRuntimeOptions)
  const searchLeadsRepository = searchLeadsRuntimeOptions.repositoryFactory?.forTenant(
    emailEnv.DEVELOPMENT_TENANT_ID ?? "default",
  )
  const linkedinRuntime = createLinkedInRuntime({
    repository: createPrismaLinkedInRepository(webPrismaClient),
    searchLeadsRepository,
    env: {
      LINKEDIN_PROVIDER: env.LINKEDIN_PROVIDER,
      LINKEDIN_SIDECAR_URL: env.LINKEDIN_SIDECAR_URL,
      EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY,
      LINKEDIN_SYNC_INTERVAL_SECONDS: env.LINKEDIN_SYNC_INTERVAL_SECONDS,
      LINKEDIN_ATTACHMENT_ROOT: env.LINKEDIN_ATTACHMENT_ROOT,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
  })
  const mediaRuntime = createMediaRuntime({
    repository: createPrismaMediaRepository(webPrismaClient),
    env: {
      AIVO_MEDIA_PROVIDER: env.AIVO_MEDIA_PROVIDER,
      AIVO_API_BASE_URL: env.AIVO_API_BASE_URL,
      AIVO_SERVICE_TOKEN: env.AIVO_SERVICE_TOKEN,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      OPENAI_IMAGE_API_KEY: env.OPENAI_IMAGE_API_KEY,
      OPENAI_IMAGE_BASE_URL: env.OPENAI_IMAGE_BASE_URL,
      OPENAI_IMAGE_MODEL: env.OPENAI_IMAGE_MODEL,
      OPENAI_IMAGE_QUALITY: env.OPENAI_IMAGE_QUALITY,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
    storageDir: mediaStorageDirFromEnvironment(env),
    // 生成提示词里的「产品：」取这里。回调是同步签名、拿不到库，所以只能回落到 productId；
    // 真实产品名接入需要把签名改成异步并查 webPrismaClient，属于单独一件事。
    productName: (productId) => productId,
  })
  const productAnalysisRuntime = createProductAnalysisRuntime({
    env: {
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
  })
  const campaignContentRuntime = createCampaignContentRuntime({
    env: {
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
  })
  const actorResolver = createRuntimeActorResolver(env, mode)
  const productInsightsRuntime = createProductInsightsRuntime({
    prisma: webPrismaClient,
    actorResolver,
    canonicalApiBaseUrl: env.WORKER_CANONICAL_API_BASE_URL ?? DEFAULT_AUTH_API_BASE_URL,
    summaryEnv: {
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
  })
  const productProfileImagesRuntime = createProductProfileImagesRuntime({
    prisma: webPrismaClient,
    actorResolver,
    env: {
      OPENAI_IMAGE_API_KEY: env.OPENAI_IMAGE_API_KEY,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_IMAGE_BASE_URL: env.OPENAI_IMAGE_BASE_URL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      OPENAI_IMAGE_MODEL: env.OPENAI_IMAGE_MODEL,
      S3_ENDPOINT: env.S3_ENDPOINT,
      S3_REGION: env.S3_REGION,
      S3_BUCKET: env.S3_BUCKET,
      S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY,
      S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE,
    },
  })
  const growthRunRuntime = createGrowthRunRuntime({
    env: {
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      // Canonical worker-chain API base. Decoupled from AIVO_API_BASE_URL (which the
      // media provider points at the remote AIVO service). Prefer a dedicated override,
      // else default to the local canonical API. Never falls back to the remote AIVO host.
      AIVO_API_BASE_URL:
        env.WORKER_CANONICAL_API_BASE_URL ?? "http://127.0.0.1:3355",
      WORKER_FIND_CUSTOMERS: env.WORKER_FIND_CUSTOMERS,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
    actorResolver,
    quota: createCanonicalGrowthRunQuota({ databaseUrl: env.CANONICAL_DATABASE_URL }),
  })
  const crmRuntime = createCrmRuntime({ actorResolver })
  const customerGroupsRuntime = createCustomerGroupsRuntime({ prisma: webPrismaClient, actorResolver })
  // Give the campaign approve flow the SAME SMTP send path the email runtime uses
  // (shared prisma email repository + nodemailer transport + idempotency/logging).
  // No SMTP is re-implemented here — sendCampaignEmail wraps email-api's executeSend.
  // Built lazily: `vite build` loads this config with mode=production on the CI runner,
  // which has no EMAIL_CREDENTIAL_KEY; the production fail-closed check must run at
  // server start (see assertEmailCredentialKeyOnStartup), not at config load.
  let campaignEmailContext: EmailServerContext | undefined
  const campaignEmailContextEnv = {
    EMAIL_CREDENTIAL_KEY: emailEnv.EMAIL_CREDENTIAL_KEY,
    NODE_ENV: emailEnv.NODE_ENV,
    APP_ENV: emailEnv.APP_ENV,
  }
  const getCampaignEmailContext = (): EmailServerContext => {
    if (campaignEmailContext) return campaignEmailContext
    campaignEmailContext = createEmailServerContext({
      env: campaignEmailContextEnv,
      repository: createPrismaEmailRepository(webPrismaClient),
    })
    return campaignEmailContext
  }
  const assertEmailCredentialKeyOnStartup = () => {
    if (emailEnv.NODE_ENV === "production" || emailEnv.APP_ENV === "production") {
      resolveEmailCredentialKey(emailEnv.EMAIL_CREDENTIAL_KEY, campaignEmailContextEnv)
    }
  }
  // Dev/preview servers (the production Web runtime is `vite preview`) fail closed at
  // config load; `vite build` only emits static assets and never needs the key.
  if (command === "serve") assertEmailCredentialKeyOnStartup()
  // Shared across the request-driven campaign API and the background follow-up
  // worker so both read/write the same SendJob rows through one prisma repo.
  const campaignRepository = createCampaignRepository(webPrismaClient)
  const campaignQueueWorker = createCampaignEmailQueueWorker(getCampaignEmailContext)
  const campaignRuntime = createCampaignRuntime({
    env,
    prisma: webPrismaClient,
    actorResolver,
    repository: campaignRepository,
    emailSender: async (input) => {
      const result = await sendCampaignEmail(getCampaignEmailContext(), {
        actorId: input.actorId,
        reviewMessageId: input.reviewMessageId,
        tenantId: input.tenantId,
        campaignId: input.campaignId,
        recipient: {
          ...(input.leadId ? { leadId: input.leadId } : {}),
          email: input.email,
          fullName: input.fullName,
          company: input.company,
        },
        subject: input.subject,
        body: input.body,
        ...(input.origin ? { origin: input.origin } : {}),
      })
      return result.ok
        ? { ok: true, duplicate: result.duplicate, status: result.status, nextAttemptAt: result.nextAttemptAt, queueOwned: result.queueOwned }
        : { ok: false, reason: result.reason, status: result.status, queueOwned: result.queueOwned }
    },
  })
  // Auto-sends due follow-up steps on an interval through the SAME SMTP path the
  // approve flow uses. OFF unless CAMPAIGN_FOLLOWUP_WORKER is enabled — see the
  // per-step idempotency key so each sequence step delivers exactly once.
  // Open-tracking pixels point at {origin}/api/v1/track/open/{token}. A background
  // send has no request to derive the origin from, so it comes from config:
  // CAMPAIGN_FOLLOWUP_ORIGIN in production (the real public HTTPS URL), else the
  // local dev/preview server so pixels resolve during local testing.
  const followupOrigin = env.CAMPAIGN_FOLLOWUP_ORIGIN?.trim() || "http://127.0.0.1:3344"
  const campaignWorkerRuntime: CampaignWorkerRuntime = createCampaignWorkerRuntime({
    repository: campaignRepository,
    env: {
      CAMPAIGN_FOLLOWUP_WORKER: env.CAMPAIGN_FOLLOWUP_WORKER,
      CAMPAIGN_FOLLOWUP_INTERVAL_SECONDS: env.CAMPAIGN_FOLLOWUP_INTERVAL_SECONDS,
      CAMPAIGN_FOLLOWUP_BATCH: env.CAMPAIGN_FOLLOWUP_BATCH,
    },
    origin: followupOrigin,
    send: async (input) => {
      const result = await sendCampaignEmail(getCampaignEmailContext(), {
        tenantId: input.tenantId,
        campaignId: input.campaignId,
        recipient: {
          leadId: input.leadId,
          email: input.email,
          fullName: input.fullName,
          company: input.company,
        },
        subject: input.subject,
        body: input.body,
        idempotencyKey: `campaign-step:${input.campaignId}:${input.stepId}:${input.leadId}`,
        sendJobId: input.sendJobId,
        deliveryKind: "step",
        ...(input.origin ? { origin: input.origin } : {}),
      })
      return result.ok
        ? { ok: true, duplicate: result.duplicate, status: result.status, nextAttemptAt: result.nextAttemptAt, queueOwned: result.queueOwned }
        : { ok: false, reason: result.reason, status: result.status, queueOwned: result.queueOwned }
    },
  })
  const websiteBackfillRuntime = createWebsiteBackfillRuntime({
    prisma: webPrismaClient,
    actorResolver,
    env: {
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      PROSPEO_API_KEY: env.PROSPEO_API_KEY,
      PROSPEO_BASE_URL: env.PROSPEO_BASE_URL,
    },
  })
  // Desktop→web lead sync: reads canonical desktop_leads (CANONICAL_DATABASE_URL) and upserts them into
  // the web customer pool. The env subset carries the canonical DB URL + poll config.
  const desktopSyncEnv = {
    CANONICAL_DATABASE_URL: env.CANONICAL_DATABASE_URL,
    DESKTOP_LEAD_SYNC_ENABLED: env.DESKTOP_LEAD_SYNC_ENABLED,
    DESKTOP_LEAD_SYNC_INTERVAL_SECONDS: env.DESKTOP_LEAD_SYNC_INTERVAL_SECONDS,
    DESKTOP_LEAD_SYNC_TENANTS: env.DESKTOP_LEAD_SYNC_TENANTS,
  }
  const desktopLeadSyncRuntime = createDesktopLeadSyncRuntime({ env: desktopSyncEnv })
  // 数字人形象训练：解析会话 actor 后按 digital_human.avatars 额度扣减（quota-gate 自读 CANONICAL_DATABASE_URL）。
  const digitalHumanRuntime = createDigitalHumanRuntime({ actorResolver })
  const settingsRuntime = createSettingsRuntime({ prisma: webPrismaClient, actorResolver })
  const dashboardAnalyticsRuntime = createDashboardAnalyticsRuntime({ prisma: webPrismaClient, actorResolver })
  const analyticsRuntime = createAnalyticsRuntime({ prisma: webPrismaClient, actorResolver })
  const autonomousReplyRunsRuntime = createAutonomousReplyRunsRuntime({ prisma: webPrismaClient, actorResolver })
  // 工作台「AI 增长建议」：复盘 Agent 基于近 30 天真实经营快照（活动/会话/线索）产出建议，按租户内存缓存。
  const growthSuggestionsRuntime = createGrowthSuggestionsRuntime({
    actorResolver,
    env: {
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      // 线索池走 canonical API；与 growth-run 同一口径，默认本机 3355，不回退到远端 AIVO。
      AIVO_API_BASE_URL: env.WORKER_CANONICAL_API_BASE_URL ?? "http://127.0.0.1:3355",
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
  })
  const composerAssetsRuntime = createComposerAssetsRuntime({
    prisma: webPrismaClient,
    actorResolver,
    env: {
      S3_ENDPOINT: env.S3_ENDPOINT,
      S3_REGION: env.S3_REGION,
      S3_BUCKET: env.S3_BUCKET,
      S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY,
      S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE,
    },
  })
  let emailRuntime: EmailRuntime | undefined
  let emailRuntimeStarted = false
  let linkedinRuntimeStarted = false
  const getEmailRuntime = (): EmailRuntime => {
    if (emailRuntime) return emailRuntime
    assertWhatsAppApiServeConfiguration({ ...env, NODE_ENV: emailEnv.NODE_ENV })
    emailRuntime = createEmailRuntime({
      prisma: webPrismaClient,
      repository: createPrismaEmailRepository(webPrismaClient),
      inboundRepository: createPrismaInboundEmailRepository(webPrismaClient),
      enableRolloutJobs: true,
      actorResolver,
      env: emailEnv,
      linkedinReply: (conversationId, request) => linkedinRuntime.handleReply(conversationId, request),
    })
    return emailRuntime
  }
  const getStartedEmailRuntime = (): EmailRuntime => {
    const runtime = getEmailRuntime()
    if (!emailRuntimeStarted) {
      runtime.start()
      emailRuntimeStarted = true
    }
    return runtime
  }
  const getStartedLinkedInRuntime = () => {
    if (!linkedinRuntimeStarted) {
      linkedinRuntime.start()
      linkedinRuntimeStarted = true
    }
    return linkedinRuntime
  }
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const pathname = request.url?.split("?")[0] ?? ""
    try {
      const runtime = pathname.startsWith(BUYER_INTELLIGENCE_API_PREFIX)
        ? buyerIntelligenceRuntime
        : isLinkedInApiPath(pathname)
          ? getStartedLinkedInRuntime()
        : isMediaApiPath(pathname)
          ? mediaRuntime
        : isProductAnalysisApiPath(pathname)
          ? productAnalysisRuntime
        : isProductProfileImagesApiPath(pathname)
          ? productProfileImagesRuntime
        : isProductInsightsApiPath(pathname)
          ? productInsightsRuntime
        : isCampaignContentApiPath(pathname)
          ? campaignContentRuntime
        : isGrowthRunApiPath(pathname)
          ? growthRunRuntime
        : isGrowthSuggestionsApiPath(pathname)
          ? growthSuggestionsRuntime
        : isWebsiteBackfillApiPath(pathname)
          ? websiteBackfillRuntime
        : isDesktopLeadSyncApiPath(pathname)
          ? desktopLeadSyncRuntime
        : isDigitalHumanApiPath(pathname)
          ? digitalHumanRuntime
        : isDashboardAnalyticsApiPath(pathname)
          ? dashboardAnalyticsRuntime
        : isAutonomousReplyRunsApiPath(pathname)
          ? autonomousReplyRunsRuntime
        : isAnalyticsApiPath(pathname)
          ? analyticsRuntime
        : isSettingsApiPath(pathname)
          ? settingsRuntime
        : isComposerAssetsApiPath(pathname)
          ? composerAssetsRuntime
        : isCustomerGroupsRuntimePath(pathname)
          ? customerGroupsRuntime
        : isCrmRuntimePath(pathname)
          ? crmRuntime
        : isEmailApiPath(pathname)
          ? getStartedEmailRuntime()
        : isCampaignApiPath(pathname)
          ? campaignRuntime
        : isSearchLeadsApiPath(pathname)
          ? searchLeadsRuntime
          : undefined

      if (!runtime) {
        next()
        return
      }

      // The session check runs inside withWebRequest because converting the
      // IncomingMessage consumes its body — a second conversion would hand the
      // runtime an empty request.
      const apiResponse = await withWebRequest(request, async (converted) => {
        if (requiresAuthenticatedSession(pathname)) {
          try {
            await actorResolver.resolve(converted)
          } catch {
            return new Response(
              JSON.stringify({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }),
              { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } },
            )
          }
        }
        return runtime.handle(converted)
      })
      response.statusCode = apiResponse.status
      apiResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await apiResponse.arrayBuffer()))
    } catch (error) {
      if (error instanceof ConversationReplyMultipartError) {
        response.statusCode = error.status
        response.setHeader("Content-Type", "application/json")
        response.end(JSON.stringify({ ok: false, error: { message: error.safeMessage } }))
        return
      }
      if (error instanceof RequestBodyTooLargeError) {
        response.statusCode = 413
        response.setHeader("Content-Type", "application/json")
        response.end(JSON.stringify({ ok: false, error: { message: "上传内容过大，请减少附件后重试。" } }))
        return
      }
      // An expired session is not a service outage. This catch used to fold both
      // into the same reply, so a logged-out customer was told the inbox service
      // was unavailable instead of being sent back to sign in.
      if (error instanceof AuthRequiredError) {
        response.statusCode = 401
        response.setHeader("Content-Type", "application/json")
        response.end(JSON.stringify({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }))
        return
      }
      if (isEmailApiPath(pathname)) {
        // The customer-facing message stays generic, but swallowing the cause
        // silently leaves an unavailable inbox impossible to diagnose.
        console.error(`[email-api] ${pathname} failed`, error)
        response.statusCode = 503
        response.setHeader("Content-Type", "application/json")
        response.end(JSON.stringify({ ok: false, error: { message: "会话服务暂时不可用，请稍后重试。" } }))
        return
      }
      response.statusCode = 500
      response.setHeader("Content-Type", "application/json")
      response.end(JSON.stringify({
        ok: false,
        error: {
          category: "unknown_provider_error",
          message: error instanceof Error ? error.message : "Buyer intelligence API runtime failed.",
        },
      }))
    }
  }

  return {
    name: "aivoya-buyer-intelligence-api",
    configureServer(server) {
      assertEmailCredentialKeyOnStartup()
      const desktopSyncPoll = startDesktopLeadSyncPoll(desktopSyncEnv, (message) => server.config.logger.info(message))
      campaignWorkerRuntime.start()
      campaignQueueWorker.start()
      server.httpServer?.once("close", () => {
        if (emailRuntimeStarted) void emailRuntime?.stop()
        if (linkedinRuntimeStarted) void linkedinRuntime.stop()
        void campaignWorkerRuntime.stop()
        void campaignQueueWorker.stop()
        desktopSyncPoll?.stop()
      })
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      assertEmailCredentialKeyOnStartup()
      const desktopSyncPoll = startDesktopLeadSyncPoll(desktopSyncEnv, (message) => server.config.logger.info(message))
      campaignWorkerRuntime.start()
      campaignQueueWorker.start()
      server.httpServer?.once("close", () => {
        if (emailRuntimeStarted) void emailRuntime?.stop()
        if (linkedinRuntimeStarted) void linkedinRuntime.stop()
        void campaignWorkerRuntime.stop()
        void campaignQueueWorker.stop()
        desktopSyncPoll?.stop()
      })
      server.middlewares.use(middleware)
    },
  }
}

export function createSearchLeadsRuntimeOptions(
  env: Record<string, string | undefined>,
  mode: string,
  factories: {
    createPrismaFactory?: () => SearchLeadsRepositoryFactory
    createInMemoryFactory?: () => SearchLeadsRepositoryFactory
    createPrismaProfileFactory?: () => ImportYetiCompanyProfileRepositoryFactory
    createInMemoryProfileFactory?: () => ImportYetiCompanyProfileRepositoryFactory
  } = {},
): SearchLeadsRuntimeOptions {
  const actorEnv = createEmailRuntimeEnv(env, mode)
  let webPrismaClient: ReturnType<typeof createPrismaClient> | undefined
  const prismaClient = () => {
    if (!webPrismaClient) {
      const webDatabaseUrl = configuredWebDatabaseUrlFromEnvironment(env)
      if (!webDatabaseUrl) throw new Error("DATABASE_URL must be configured for PostgreSQL")
      webPrismaClient = createPrismaClient(webDatabaseUrl)
    }
    return webPrismaClient
  }
  const repositoryFactory = factories.createPrismaFactory
    ? factories.createPrismaFactory()
    : factories.createInMemoryFactory
      ? factories.createInMemoryFactory()
      : createPrismaSearchLeadsRepositoryFactory(prismaClient())
  const importYetiProfileRepositoryFactory = factories.createPrismaProfileFactory
    ? factories.createPrismaProfileFactory()
    : factories.createInMemoryProfileFactory
      ? factories.createInMemoryProfileFactory()
      : createPrismaImportYetiCompanyProfileRepositoryFactory(prismaClient())
  return {
    env: {
      TRADE_DATA_PROVIDER: env.TRADE_DATA_PROVIDER,
      IMPORTYETI_API_KEY: env.IMPORTYETI_API_KEY,
      IMPORTYETI_BASE_URL: env.IMPORTYETI_BASE_URL,
      IMPORTYETI_SEARCH_URL: env.IMPORTYETI_SEARCH_URL,
      IMPORTYETI_SEARCH_CREDIT_COST: env.IMPORTYETI_SEARCH_CREDIT_COST,
      LEAD_SEARCH_PROVIDER: env.LEAD_SEARCH_PROVIDER,
      OUTSCRAPER_API_KEY: env.OUTSCRAPER_API_KEY,
      COMPANY_DISCOVERY_PROVIDER: env.COMPANY_DISCOVERY_PROVIDER,
      LEAD_ENRICHMENT_PROVIDER: env.LEAD_ENRICHMENT_PROVIDER,
      APOLLO_API_KEY: env.APOLLO_API_KEY,
      APOLLO_ENABLE_PERSON_ENRICHMENT: env.APOLLO_ENABLE_PERSON_ENRICHMENT,
      PEOPLEDATALABS_API_KEY: env.PEOPLEDATALABS_API_KEY,
      PEOPLEDATALABS_MAX_CONTACTS_PER_COMPANY: env.PEOPLEDATALABS_MAX_CONTACTS_PER_COMPANY,
      PEOPLEDATALABS_MAX_COMPANIES_PER_SEARCH: env.PEOPLEDATALABS_MAX_COMPANIES_PER_SEARCH,
      OUTSCRAPER_CONTACTS_ENRICHMENT: env.OUTSCRAPER_CONTACTS_ENRICHMENT,
      EMAIL_VERIFICATION_PROVIDER: env.EMAIL_VERIFICATION_PROVIDER,
      EMAIL_VERIFIER_API_KEY: env.EMAIL_VERIFIER_API_KEY,
      ZEROBOUNCE_API_KEY: env.ZEROBOUNCE_API_KEY,
      EMAIL_VERIFY_MCP_URL: env.EMAIL_VERIFY_MCP_URL,
      EMAIL_VERIFY_MCP_TOKEN: env.EMAIL_VERIFY_MCP_TOKEN,
      PHONE_VERIFY_MCP_URL: env.PHONE_VERIFY_MCP_URL,
      PHONE_VERIFY_MCP_TOKEN: env.PHONE_VERIFY_MCP_TOKEN,
      LEAD_INTELLIGENCE_PROVIDER: env.LEAD_INTELLIGENCE_PROVIDER,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      ...actorEnv,
    },
    fetch: typeof fetch === "function" ? outboundFetch : undefined,
    actorResolver: createRuntimeActorResolver(env, mode),
    repositoryFactory: repositoryFactory,
    importYetiProfileRepositoryFactory,
  }
}

export function createRuntimeActorResolver(
  env: Record<string, string | undefined>,
  mode: string,
): ActorResolver {
  const actorEnv = createEmailRuntimeEnv(env, mode)
  if (actorEnv.NODE_ENV === "production") {
    return createAuthenticatedActorResolver({
      apiBaseUrl: env.AUTH_API_BASE_URL ?? "http://127.0.0.1:3355",
      fetch: typeof fetch === "function" ? outboundFetch : undefined,
    })
  }
  return createDevelopmentActorResolver(actorEnv)
}

export async function withWebRequest<T>(
  request: IncomingMessage,
  handle: (converted: Request) => Promise<T>,
): Promise<T> {
  const converted = await toWebRequest(request)
  try {
    return await handle(converted)
  } finally {
    await cleanupStagedConversationReply(converted)
  }
}

export async function toWebRequest(
  request: IncomingMessage,
  maxBodyBytes = requestBodyLimit(request),
): Promise<Request> {
  const protocol = firstHeader(request.headers["x-forwarded-proto"]) ?? "http"
  const host = firstHeader(request.headers.host) ?? "localhost"
  const url = `${protocol}://${host}${request.url ?? "/"}`
  const method = request.method ?? "GET"
  const headers = toWebHeaders(request)

  if (isMultipartConversationReply(request, method)) {
    const staged = await stageConversationReplyMultipart(request)
    const converted = new Request(url, { method, headers })
    registerStagedConversationReply(converted, staged)
    return converted
  }

  return new Request(url, {
    method,
    headers,
    body: method === "GET" || method === "HEAD"
      ? undefined
      : await readRequestBody(request, maxBodyBytes),
  })
}

function isMultipartConversationReply(request: IncomingMessage, method: string): boolean {
  const pathname = request.url?.split("?")[0] ?? ""
  const contentType = firstHeader(request.headers["content-type"])?.toLowerCase() ?? ""
  return method === "POST"
    && /^\/api\/v1\/conversations\/[^/]+\/reply$/.test(pathname)
    && contentType.startsWith("multipart/form-data")
}

function requestBodyLimit(request: IncomingMessage): number {
  const contentType = firstHeader(request.headers["content-type"])?.toLowerCase() ?? ""
  if (contentType.startsWith("multipart/form-data")) return MAX_MULTIPART_REQUEST_BODY_BYTES
  const pathname = request.url?.split("?")[0] ?? ""
  if (isProductAnalysisApiPath(pathname)) return MAX_PRODUCT_ANALYSIS_BODY_BYTES
  return MAX_JSON_REQUEST_BODY_BYTES
}

function toWebHeaders(request: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) {
      value.forEach((entry) => headers.append(key, entry))
    } else if (typeof value === "string") {
      headers.set(key, value)
    }
  }
  return headers
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function readRequestBody(request: IncomingMessage, maxBodyBytes: number): Promise<ArrayBuffer> {
  const declaredLength = Number.parseInt(firstHeader(request.headers["content-length"]) ?? "", 10)
  if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
    request.destroy()
    return Promise.reject(new RequestBodyTooLargeError())
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const cleanup = () => {
      request.off("data", onData)
      request.off("end", onEnd)
      request.off("error", onError)
    }
    const onData = (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > maxBodyBytes) {
        cleanup()
        request.destroy()
        reject(new RequestBodyTooLargeError())
        return
      }
      chunks.push(buffer)
    }
    const onEnd = () => {
      cleanup()
      const buffer = Buffer.concat(chunks)
      resolve(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    request.on("data", onData)
    request.on("end", onEnd)
    request.on("error", onError)
  })
}
