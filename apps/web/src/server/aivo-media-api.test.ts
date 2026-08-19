import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createInMemoryMediaRepository, isMediaApiPath } from "./aivo-media-api"
import { createMediaRuntime, type MediaRuntime } from "./aivo-media-runtime"

const PRODUCT_NAMES: Record<string, string> = {
  gear: "座椅调角器精冲齿板",
  buckle: "安全带锁扣精冲组件",
}

interface TestContext {
  runtime: MediaRuntime
  storageDir: string
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function createTestContext(input: {
  env?: Record<string, string | undefined>
  fetch?: typeof fetch
} = {}): TestContext {
  const storageDir = mkdtempSync(path.join(tmpdir(), "aivoya-media-test-"))
  cleanups.push(() => rmSync(storageDir, { recursive: true, force: true }))
  const runtime = createMediaRuntime({
    env: { AIVO_MEDIA_PROVIDER: "mock", ...input.env },
    storageDir,
    productName: (productId) => PRODUCT_NAMES[productId] ?? productId,
    now: () => "2026-08-04T00:00:00.000Z",
    ...(input.fetch ? { fetch: input.fetch } : {}),
  })
  return { runtime, storageDir }
}

function createJobRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/v1/media/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
}

async function pollJob(runtime: MediaRuntime, jobId: string): Promise<Response> {
  return runtime.handle(new Request(`http://localhost/api/v1/media/jobs/${jobId}`))
}

const POSTER_BODY = {
  type: "poster",
  productId: "gear",
  channel: "linkedin",
  market: "德国",
  role: "采购负责人",
}

describe("isMediaApiPath", () => {
  it("matches the media prefix only", () => {
    expect(isMediaApiPath("/api/v1/media")).toBe(true)
    expect(isMediaApiPath("/api/v1/media/jobs")).toBe(true)
    expect(isMediaApiPath("/api/v1/media/assets/x/file")).toBe(true)
    expect(isMediaApiPath("/api/v1/medias")).toBe(false)
    expect(isMediaApiPath("/api/v1/linkedin")).toBe(false)
  })
})

describe("media jobs api", () => {
  it("creates a poster job, polls to done, serves the file, and lists the asset", async () => {
    const { runtime } = createTestContext()

    const create = await runtime.handle(createJobRequest(POSTER_BODY))
    expect(create.status).toBe(202)
    const created = await create.json()
    expect(created.ok).toBe(true)
    expect(typeof created.jobId).toBe("string")

    const firstPoll = await (await pollJob(runtime, created.jobId)).json()
    expect(firstPoll).toMatchObject({ ok: true, status: "pending" })
    const secondPoll = await (await pollJob(runtime, created.jobId)).json()
    expect(secondPoll).toMatchObject({ ok: true, status: "pending" })

    const doneResponse = await pollJob(runtime, created.jobId)
    const done = await doneResponse.json()
    expect(done.ok).toBe(true)
    expect(done.status).toBe("done")
    expect(done.asset.type).toBe("poster")
    expect(done.asset.demo).toBe(true)
    expect(done.asset.title).toBe("德国·采购负责人·海报")
    expect(done.asset.productId).toBe("gear")
    expect(done.asset.prompt).toContain("面向德国市场")
    expect(done.asset.prompt).toContain("必须使用德语")
    expect(done.asset.fileUrl).toBe(`/api/v1/media/assets/${done.asset.id}/file`)
    expect(done.asset.mimeType).toBe("image/svg+xml")

    const file = await runtime.handle(new Request(`http://localhost${done.asset.fileUrl}`))
    expect(file.status).toBe(200)
    expect(file.headers.get("Content-Type")).toContain("image/svg+xml")
    const svg = await file.text()
    expect(svg).toContain("<svg")

    const assets = await (await runtime.handle(new Request("http://localhost/api/v1/media/assets"))).json()
    expect(assets.ok).toBe(true)
    expect(assets.assets[0].id).toBe(done.asset.id)
    expect(assets.assets[0].productId).toBe("gear")
    expect(assets.assets[0].demo).toBe(true)
  })

  it("returns the same job with duplicate: true when the body repeats", async () => {
    const { runtime } = createTestContext()
    const first = await (await runtime.handle(createJobRequest(POSTER_BODY))).json()
    const secondResponse = await runtime.handle(createJobRequest(POSTER_BODY))
    expect(secondResponse.status).toBe(200)
    const second = await secondResponse.json()
    expect(second.ok).toBe(true)
    expect(second.duplicate).toBe(true)
    expect(second.jobId).toBe(first.jobId)
  })

  it("omits the copy-language instruction for unmapped markets", async () => {
    const { runtime } = createTestContext()
    const create = await runtime.handle(createJobRequest({ ...POSTER_BODY, market: "全球" }))
    expect(create.status).toBe(202)
    const created = await create.json()
    await pollJob(runtime, created.jobId)
    await pollJob(runtime, created.jobId)
    const done = await (await pollJob(runtime, created.jobId)).json()
    expect(done.status).toBe("done")
    expect(done.asset.prompt).toContain("面向全球市场")
    expect(done.asset.prompt).not.toContain("必须使用")
  })

  it("honours the Idempotency-Key header across different bodies", async () => {
    const { runtime } = createTestContext()
    const first = await (await runtime.handle(createJobRequest(POSTER_BODY, { "Idempotency-Key": "key-1" }))).json()
    const second = await (await runtime.handle(createJobRequest({ ...POSTER_BODY, market: "美国" }, { "Idempotency-Key": "key-1" }))).json()
    expect(second.duplicate).toBe(true)
    expect(second.jobId).toBe(first.jobId)
  })

  it("generates copy via OpenAI and stores textContent immediately", async () => {
    const openaiFetch: typeof fetch = async (url) => {
      expect(String(url)).toBe("https://openai.test/v1/chat/completions")
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "这是为德国市场撰写的营销文案。" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }
    const { runtime } = createTestContext({
      env: { OPENAI_API_KEY: "sk-test", OPENAI_BASE_URL: "https://openai.test", OPENAI_MODEL: "gpt-test" },
      fetch: openaiFetch,
    })
    const response = await runtime.handle(createJobRequest({ ...POSTER_BODY, type: "copy" }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.status).toBe("done")
    expect(body.asset.textContent).toBe("这是为德国市场撰写的营销文案。")
    expect(body.asset.demo).toBe(false)
    expect(body.asset.productId).toBe("gear")
    expect(body.asset.title).toBe("德国·采购负责人·营销文案")

    const job = await (await pollJob(runtime, body.jobId)).json()
    expect(job.status).toBe("done")
    expect(job.asset.id).toBe(body.asset.id)
  })

  it("returns 503 when OPENAI_API_KEY is missing for copy jobs", async () => {
    const { runtime } = createTestContext({ env: { OPENAI_API_KEY: undefined } })
    const response = await runtime.handle(createJobRequest({ ...POSTER_BODY, type: "copy" }))
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.ok).toBe(false)
    expect(body.error.message).toContain("未配置 OpenAI")
  })

  it("rejects invalid types with 400 and unknown jobs with 404", async () => {
    const { runtime } = createTestContext()
    const invalid = await runtime.handle(createJobRequest({ ...POSTER_BODY, type: "video" }))
    expect(invalid.status).toBe(400)
    const invalidBody = await invalid.json()
    expect(invalidBody.ok).toBe(false)

    const missing = await runtime.handle(createJobRequest({ type: "poster" }))
    expect(missing.status).toBe(400)

    const unknown = await pollJob(runtime, "job-does-not-exist")
    expect(unknown.status).toBe(404)
  })

  it("marks the job failed with the rate-limit message when the live provider throttles", async () => {
    const liveFetch: typeof fetch = async (_url, init) => {
      if (init?.method === "POST") {
        return new Response(
          JSON.stringify({ id: "aivo-job-1", state: "queued", operation: "poster" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }
      return new Response(
        JSON.stringify({ error: { code: "PROVIDER_RATE_LIMITED", message: "slow down" } }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      )
    }
    const { runtime } = createTestContext({
      env: {
        AIVO_MEDIA_PROVIDER: "live",
        AIVO_API_BASE_URL: "https://aivo.test",
        AIVO_SERVICE_TOKEN: "token",
      },
      fetch: liveFetch,
    })
    const created = await (await runtime.handle(createJobRequest(POSTER_BODY))).json()
    expect(created.ok).toBe(true)

    const poll = await (await pollJob(runtime, created.jobId)).json()
    expect(poll).toMatchObject({ ok: true, status: "failed", error: "AIVO 生成限流，请稍后重试" })

    const assets = await (await runtime.handle(new Request("http://localhost/api/v1/media/assets"))).json()
    expect(assets.assets).toHaveLength(0)

    // The failure sticks — a later poll still reports failed without calling the provider again.
    const again = await (await pollJob(runtime, created.jobId)).json()
    expect(again.status).toBe("failed")
  })

  it("returns 404 for missing asset files", async () => {
    const { runtime } = createTestContext()
    const missing = await runtime.handle(new Request("http://localhost/api/v1/media/assets/nope/file"))
    expect(missing.status).toBe(404)
  })

  it("answers in Chinese when the live AIVO service is not built yet (createJob 404)", async () => {
    const liveFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Not Found" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })
    const { runtime } = createTestContext({
      env: {
        AIVO_MEDIA_PROVIDER: "live",
        AIVO_API_BASE_URL: "https://aivo.test",
        AIVO_SERVICE_TOKEN: "token",
      },
      fetch: liveFetch,
    })
    const response = await runtime.handle(createJobRequest(POSTER_BODY))
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body.ok).toBe(false)
    expect(body.error.message).toBe("AIVO 媒体服务未就绪")
  })

  it("answers in Chinese when the live AIVO service is unreachable (network failure)", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("connect ECONNREFUSED")
    }
    const { runtime } = createTestContext({
      env: {
        AIVO_MEDIA_PROVIDER: "live",
        AIVO_API_BASE_URL: "https://aivo.test",
        AIVO_SERVICE_TOKEN: "token",
      },
      fetch: failingFetch,
    })
    const response = await runtime.handle(createJobRequest(POSTER_BODY))
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body.ok).toBe(false)
    expect(body.error.message).toBe("AIVO 媒体服务未就绪")
  })

  it("never leaks English provider messages for unrecognised live failures", async () => {
    const liveFetch: typeof fetch = async () =>
      new Response("Internal Server Error", { status: 500 })
    const { runtime } = createTestContext({
      env: {
        AIVO_MEDIA_PROVIDER: "live",
        AIVO_API_BASE_URL: "https://aivo.test",
        AIVO_SERVICE_TOKEN: "token",
      },
      fetch: liveFetch,
    })
    const response = await runtime.handle(createJobRequest(POSTER_BODY))
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body.ok).toBe(false)
    expect(body.error.message).toBe("AIVO 生成失败，请稍后重试。")
  })

  it("keeps the demo badge on mock-generated assets after the server flips to live", async () => {
    const repository = createInMemoryMediaRepository()
    const mockContext = createTestContext()
    const mockRuntime = createMediaRuntime({
      env: { AIVO_MEDIA_PROVIDER: "mock" },
      repository,
      storageDir: mockContext.storageDir,
      productName: (productId) => PRODUCT_NAMES[productId] ?? productId,
      now: () => "2026-08-04T00:00:00.000Z",
    })
    const created = await (await mockRuntime.handle(createJobRequest(POSTER_BODY))).json()
    for (let i = 0; i < 3; i += 1) await pollJob(mockRuntime, created.jobId)
    const done = await (await pollJob(mockRuntime, created.jobId)).json()
    expect(done.status).toBe("done")
    expect(done.asset.demo).toBe(true)

    // A live-mode server listing the same assets must still flag them as demo.
    const liveRuntime = createMediaRuntime({
      env: {
        AIVO_MEDIA_PROVIDER: "live",
        AIVO_API_BASE_URL: "https://aivo.test",
        AIVO_SERVICE_TOKEN: "token",
      },
      repository,
      storageDir: mockContext.storageDir,
      fetch: async () => new Response("{}", { status: 200 }),
      now: () => "2026-08-04T00:00:00.000Z",
    })
    const assets = await (await liveRuntime.handle(new Request("http://localhost/api/v1/media/assets"))).json()
    expect(assets.ok).toBe(true)
    expect(assets.assets).toHaveLength(1)
    expect(assets.assets[0].id).toBe(done.asset.id)
    expect(assets.assets[0].demo).toBe(true)
  })
})
