import path from "path"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { createBuyerIntelligenceRuntime } from "./src/server/buyer-intelligence-runtime"
import { createEmailRuntime, isEmailApiPath } from "./src/server/email-runtime"
import { createPrismaInboundEmailRepository } from "./src/server/inbound-email-prisma-repository"
import { createPrismaEmailRepository } from "./src/server/email-prisma-repository"
import { createSearchLeadsRuntime, isSearchLeadsApiPath } from "./src/server/search-leads-runtime"
import { createPrismaSearchLeadsRepository } from "./src/server/search-leads-prisma-repository"
import { createLinkedInRuntime, isLinkedInApiPath } from "./src/server/linkedin-runtime"
import { createPrismaLinkedInRepository } from "./src/server/linkedin-prisma-repository"
import { createMediaRuntime, isMediaApiPath } from "./src/server/aivo-media-runtime"
import { createPrismaMediaRepository } from "./src/server/aivo-media-prisma-repository"
import { PRODUCTS } from "./src/data/mock"

const BUYER_INTELLIGENCE_API_PREFIX = "/api/v1/buyer-intelligence"

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), "") }

  return {
    // 相对 base + 单文件内联：预览/下载场景在任意子路径（甚至无末尾斜杠）下都能加载，
    // JS/CSS 全部内联进 index.html，彻底消除静态资源 404 白屏风险。
    base: './',
    plugins: [inspectAttr(), react(), viteSingleFile(), buyerIntelligenceApiPlugin(env)],
    server: {
      host: '127.0.0.1',
      port: 3344,
      strictPort: true,
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  }
});

function buyerIntelligenceApiPlugin(env: Record<string, string | undefined>): Plugin {
  const buyerIntelligenceRuntime = createBuyerIntelligenceRuntime({
    env,
    fetch: typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
  })
  // Persist leads to SQLite when DATABASE_URL is configured; otherwise fall
  // back to the in-memory repository (used by unit tests).
  const searchLeadsRepository = env.DATABASE_URL
    ? createPrismaSearchLeadsRepository()
    : undefined
  const searchLeadsRuntime = createSearchLeadsRuntime({
    repository: searchLeadsRepository,
    env: {
      TRADE_DATA_PROVIDER: env.TRADE_DATA_PROVIDER,
      IMPORTYETI_API_KEY: env.IMPORTYETI_API_KEY,
      IMPORTYETI_BASE_URL: env.IMPORTYETI_BASE_URL,
      IMPORTYETI_SEARCH_URL: env.IMPORTYETI_SEARCH_URL,
      IMPORTYETI_SEARCH_CREDIT_COST: env.IMPORTYETI_SEARCH_CREDIT_COST,
      LEAD_SEARCH_PROVIDER: env.LEAD_SEARCH_PROVIDER,
      OUTSCRAPER_API_KEY: env.OUTSCRAPER_API_KEY,
      LEAD_ENRICHMENT_PROVIDER: env.LEAD_ENRICHMENT_PROVIDER,
      APOLLO_API_KEY: env.APOLLO_API_KEY,
      APOLLO_ENABLE_PERSON_ENRICHMENT: env.APOLLO_ENABLE_PERSON_ENRICHMENT,
      EMAIL_VERIFICATION_PROVIDER: env.EMAIL_VERIFICATION_PROVIDER,
      EMAIL_VERIFIER_API_KEY: env.EMAIL_VERIFIER_API_KEY,
      ZEROBOUNCE_API_KEY: env.ZEROBOUNCE_API_KEY,
      LEAD_INTELLIGENCE_PROVIDER: env.LEAD_INTELLIGENCE_PROVIDER,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    },
    fetch: typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
  })
  const linkedinRuntime = createLinkedInRuntime({
    repository: env.DATABASE_URL ? createPrismaLinkedInRepository() : undefined,
    searchLeadsRepository,
    env: {
      LINKEDIN_PROVIDER: env.LINKEDIN_PROVIDER,
      LINKEDIN_SIDECAR_URL: env.LINKEDIN_SIDECAR_URL,
      EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY,
      LINKEDIN_SYNC_INTERVAL_SECONDS: env.LINKEDIN_SYNC_INTERVAL_SECONDS,
    },
    fetch: typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
  })
  const mediaRuntime = createMediaRuntime({
    repository: env.DATABASE_URL ? createPrismaMediaRepository() : undefined,
    env: {
      AIVO_MEDIA_PROVIDER: env.AIVO_MEDIA_PROVIDER,
      AIVO_API_BASE_URL: env.AIVO_API_BASE_URL,
      AIVO_SERVICE_TOKEN: env.AIVO_SERVICE_TOKEN,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    },
    fetch: typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
    productName: (productId) => PRODUCTS.find((product) => product.id === productId)?.name ?? productId,
  })
  const emailRuntime = createEmailRuntime({
    repository: env.DATABASE_URL ? createPrismaEmailRepository() : undefined,
    inboundRepository: env.DATABASE_URL ? createPrismaInboundEmailRepository() : undefined,
    env: {
      EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_MODEL: env.OPENAI_MODEL,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
      IMAP_SYNC_INTERVAL_SECONDS: env.IMAP_SYNC_INTERVAL_SECONDS,
    },
    linkedinReply: (conversationId, request) => linkedinRuntime.handleReply(conversationId, request),
  })
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const pathname = request.url?.split("?")[0] ?? ""
    const runtime = pathname.startsWith(BUYER_INTELLIGENCE_API_PREFIX)
      ? buyerIntelligenceRuntime
      : isLinkedInApiPath(pathname)
        ? linkedinRuntime
      : isMediaApiPath(pathname)
        ? mediaRuntime
      : isEmailApiPath(pathname)
        ? emailRuntime
      : isSearchLeadsApiPath(pathname)
        ? searchLeadsRuntime
        : undefined

    if (!runtime) {
      next()
      return
    }

    try {
      const apiResponse = await runtime.handle(await toWebRequest(request))
      response.statusCode = apiResponse.status
      apiResponse.headers.forEach((value, key) => response.setHeader(key, value))
      response.end(Buffer.from(await apiResponse.arrayBuffer()))
    } catch (error) {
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
      emailRuntime.start()
      if (env.DATABASE_URL) linkedinRuntime.start()
      server.httpServer?.once("close", () => {
        void emailRuntime.stop()
        void linkedinRuntime.stop()
      })
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      emailRuntime.start()
      if (env.DATABASE_URL) linkedinRuntime.start()
      server.httpServer?.once("close", () => {
        void emailRuntime.stop()
        void linkedinRuntime.stop()
      })
      server.middlewares.use(middleware)
    },
  }
}

async function toWebRequest(request: IncomingMessage): Promise<Request> {
  const protocol = firstHeader(request.headers["x-forwarded-proto"]) ?? "http"
  const host = firstHeader(request.headers.host) ?? "localhost"
  const url = `${protocol}://${host}${request.url ?? "/"}`
  const method = request.method ?? "GET"

  return new Request(url, {
    method,
    headers: toWebHeaders(request),
    body: method === "GET" || method === "HEAD" ? undefined : await readRequestBody(request),
  })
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

function readRequestBody(request: IncomingMessage): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
    request.on("end", () => {
      const buffer = Buffer.concat(chunks)
      resolve(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
    })
    request.on("error", reject)
  })
}
