import { describe, expect, it } from "vitest"
import {
  AivoMediaProviderError,
  createAivoMediaProvider,
} from "./aivo-media-provider"

function liveProvider(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return createAivoMediaProvider({
    env: {
      AIVO_MEDIA_PROVIDER: "live",
      AIVO_API_BASE_URL: "https://aivo.example.com",
      AIVO_SERVICE_TOKEN: "token-123",
    },
    fetch: (url, init) => Promise.resolve(handler(String(url), init)),
    now: () => "2026-08-04T00:00:00.000Z",
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

describe("live provider", () => {
  it("createJob sends exact headers and snake_case body, and maps the 202 response", async () => {
    const provider = liveProvider((url, init) => {
      expect(url).toBe("https://aivo.example.com/api/v1/media/image-jobs")
      expect(init?.method).toBe("POST")
      const headers = new Headers(init?.headers)
      expect(headers.get("Authorization")).toBe("Bearer token-123")
      expect(headers.get("Content-Type")).toBe("application/json")
      expect(headers.get("Idempotency-Key")).toBe("idem-1")
      expect(headers.get("X-AIVO-Workspace")).toBe("tenant_123")
      // Provider maps our snake_case request onto AIVO V1's camelCase contract
      // (imageUrls/aspectRatio) — see aivo-media-provider.ts createJob.
      expect(JSON.parse(String(init?.body))).toEqual({
        operation: "poster",
        request: {
          prompt: "生成海报",
          imageUrls: ["https://aivoya-storage.example/gear.png"],
          aspectRatio: "4:5",
          language: "de-DE",
          options: { quality: "high" },
        },
      })
      return jsonResponse(
        { id: "amj_01JPOSTER", state: "queued", operation: "poster", status_url: "/api/v1/media/jobs/amj_01JPOSTER" },
        202,
      )
    })
    const job = await provider.createJob({
      operation: "poster",
      idempotencyKey: "idem-1",
      workspace: "tenant_123",
      request: {
        prompt: "生成海报",
        input_urls: ["https://aivoya-storage.example/gear.png"],
        aspect_ratio: "4:5",
        language: "de-DE",
        options: { quality: "high" },
        metadata: { tenant_id: "tenant_123" },
      },
    })
    expect(job).toEqual({
      id: "amj_01JPOSTER",
      state: "queued",
      operation: "poster",
      statusUrl: "/api/v1/media/jobs/amj_01JPOSTER",
    })
  })

  it("getJob maps a succeeded job with output_urls to outputUrls", async () => {
    const provider = liveProvider((url, init) => {
      expect(url).toBe("https://aivo.example.com/api/v1/media/jobs/amj_01JPOSTER")
      const headers = new Headers(init?.headers)
      expect(headers.get("Authorization")).toBe("Bearer token-123")
      return jsonResponse({
        id: "amj_01JPOSTER",
        state: "succeeded",
        operation: "poster",
        result: {
          output_urls: ["https://aivo-output.example/amj_01JPOSTER/01.webp"],
          mime_type: "image/webp",
        },
      })
    })
    const job = await provider.getJob("amj_01JPOSTER")
    expect(job.state).toBe("succeeded")
    expect(job.result).toEqual({
      outputUrls: ["https://aivo-output.example/amj_01JPOSTER/01.webp"],
      mimeType: "image/webp",
    })
  })

  it("maps a 429 body error code to provider_rate_limited", async () => {
    const provider = liveProvider(() =>
      jsonResponse({ error: { code: "PROVIDER_RATE_LIMITED", message: "slow down" } }, 429))
    const error = await provider.getJob("amj_1").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AivoMediaProviderError)
    expect((error as AivoMediaProviderError).category).toBe("provider_rate_limited")
    expect((error as AivoMediaProviderError).statusCode).toBe(429)
  })

  it("reports provider_unavailable on network failure (no mock fallback)", async () => {
    const provider = createAivoMediaProvider({
      env: {
        AIVO_MEDIA_PROVIDER: "live",
        AIVO_API_BASE_URL: "https://aivo.example.com",
        AIVO_SERVICE_TOKEN: "token-123",
      },
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      now: () => "2026-08-04T00:00:00.000Z",
    })
    expect(provider.mode).toBe("live")
    const error = await provider.getJob("amj_1").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AivoMediaProviderError)
    expect((error as AivoMediaProviderError).category).toBe("provider_unavailable")
  })

  it("throws provider_not_configured when live mode has no service token", async () => {
    const provider = createAivoMediaProvider({
      env: { AIVO_MEDIA_PROVIDER: "live", AIVO_API_BASE_URL: "https://aivo.example.com" },
      fetch: () => Promise.reject(new Error("should not be called")),
      now: () => "2026-08-04T00:00:00.000Z",
    })
    const error = await provider.getJob("amj_1").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AivoMediaProviderError)
    expect((error as AivoMediaProviderError).category).toBe("provider_not_configured")
    const createError = await provider
      .createJob({ operation: "poster", request: { prompt: "x" }, idempotencyKey: "k", workspace: "w" })
      .catch((e: unknown) => e)
    expect((createError as AivoMediaProviderError).category).toBe("provider_not_configured")
  })
})

describe("mock provider", () => {
  it("cycles queued → running → succeeded with a placeholder SVG data URL", async () => {
    const provider = createAivoMediaProvider({ env: {}, now: () => "2026-08-04T00:00:00.000Z" })
    expect(provider.mode).toBe("mock")
    const created = await provider.createJob({
      operation: "poster",
      request: { prompt: "演示" },
      idempotencyKey: "idem-1",
      workspace: "tenant_123",
    })
    expect(created.id).toBe("mock-job-1")
    expect(created.state).toBe("queued")
    expect(created.operation).toBe("poster")

    const first = await provider.getJob(created.id)
    expect(first.state).toBe("queued")
    const second = await provider.getJob(created.id)
    expect(second.state).toBe("running")
    const third = await provider.getJob(created.id)
    expect(third.state).toBe("succeeded")
    expect(third.result?.outputUrls?.[0]).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(third.result?.mimeType).toBe("image/svg+xml")
    const svg = Buffer.from(third.result!.outputUrls[0].split(",")[1], "base64").toString("utf-8")
    expect(svg).toContain("800")
    expect(svg).toContain("1000")
    expect(svg).toContain("演示")
    expect(svg).toContain("poster")
  })
})
