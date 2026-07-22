import path from "path"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { createBuyerIntelligenceRuntime } from "./src/server/buyer-intelligence-runtime"

const BUYER_INTELLIGENCE_API_PREFIX = "/api/v1/buyer-intelligence"

// https://vite.dev/config/
export default defineConfig({
  // 相对 base + 单文件内联：预览/下载场景在任意子路径（甚至无末尾斜杠）下都能加载，
  // JS/CSS 全部内联进 index.html，彻底消除静态资源 404 白屏风险。
  base: './',
  plugins: [buyerIntelligenceApiPlugin(), inspectAttr(), react(), viteSingleFile()],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

function buyerIntelligenceApiPlugin(): Plugin {
  const runtime = createBuyerIntelligenceRuntime({
    env: process.env,
    fetch: typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
  })
  const middleware = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    if (!request.url?.startsWith(BUYER_INTELLIGENCE_API_PREFIX)) {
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
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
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
