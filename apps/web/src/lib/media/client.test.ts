import { describe, expect, it } from "vitest"
import { createMediaJob, getMediaJob, listMediaAssets } from "./client"

describe("media client", () => {
  it("returns a usable error when the media API request is interrupted", async () => {
    const result = await listMediaAssets({
      fetch: async () => {
        throw new TypeError("Failed to fetch")
      },
    })

    expect(result).toEqual({
      ok: false,
      error: {
        message: "无法连接媒体服务，请确认服务正在运行后重试。",
      },
    })
  })

  it("posts the job input as JSON when creating a media job", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await createMediaJob(
      { type: "poster", productId: "gear", channel: "landing", market: "德国", role: "采购负责人" },
      {
        apiBaseUrl: "https://api.example.com/",
        fetch: async (url, init) => {
          calls.push({ url: String(url), init: init ?? {} })
          return new Response(JSON.stringify({ ok: true, jobId: "media-abc" }), { status: 202 })
        },
      },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("https://api.example.com/api/v1/media/jobs")
    expect(calls[0]?.init.method).toBe("POST")
    expect((calls[0]?.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json")
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      type: "poster",
      productId: "gear",
      channel: "landing",
      market: "德国",
      role: "采购负责人",
    })
    expect(result.ok && result.jobId).toBe("media-abc")
  })

  it("surfaces duplicate markers and server error messages from job creation", async () => {
    const duplicate = await createMediaJob(
      { type: "copy", productId: "gear", channel: "email", market: "德国", role: "采购负责人" },
      {
        apiBaseUrl: "",
        fetch: async () => new Response(JSON.stringify({ ok: true, jobId: "media-1", duplicate: true })),
      },
    )
    expect(duplicate.ok && duplicate.duplicate).toBe(true)

    const rejected = await createMediaJob(
      { type: "copy", productId: "", channel: "", market: "", role: "" },
      {
        apiBaseUrl: "",
        fetch: async () => new Response(JSON.stringify({
          ok: false,
          error: { message: "缺少必填字段（productId/channel/market/role）。" },
        }), { status: 400 }),
      },
    )
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.error.message).toContain("缺少必填字段")
  })

  it("passes referenceImage through into the job request body", async () => {
    let body: Record<string, unknown> | undefined
    const result = await createMediaJob(
      {
        type: "poster",
        productId: "analyzed-1",
        channel: "email",
        market: "德国",
        role: "采购负责人",
        referenceImage: "data:image/jpeg;base64,REFIMG",
      },
      {
        apiBaseUrl: "",
        fetch: async (_url, init) => {
          body = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(JSON.stringify({ ok: true, jobId: "media-ref" }))
        },
      },
    )

    expect(result.ok && result.jobId).toBe("media-ref")
    expect(body?.referenceImage).toBe("data:image/jpeg;base64,REFIMG")
  })

  it("omits referenceImage from the request body when not provided", async () => {
    let body: Record<string, unknown> | undefined
    await createMediaJob(
      { type: "poster", productId: "gear", channel: "email", market: "德国", role: "采购负责人" },
      {
        apiBaseUrl: "",
        fetch: async (_url, init) => {
          body = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(JSON.stringify({ ok: true, jobId: "media-2" }))
        },
      },
    )

    expect(body && "referenceImage" in body).toBe(false)
  })

  it("polls the job endpoint with GET and returns status payloads", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const pending = await getMediaJob("media-1", {
      apiBaseUrl: "",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({ ok: true, status: "pending" }))
      },
    })

    expect(calls[0]?.url).toBe("/api/v1/media/jobs/media-1")
    expect(calls[0]?.init.method).toBe("GET")
    expect(pending.ok && pending.status).toBe("pending")

    const done = await getMediaJob("media-1", {
      apiBaseUrl: "",
      fetch: async () => new Response(JSON.stringify({
        ok: true,
        status: "done",
        asset: {
          id: "asset-1",
          type: "poster",
          title: "德国·采购负责人·海报",
          prompt: "…",
          market: "德国",
          channel: "landing",
          role: "采购负责人",
          status: "draft",
          textContent: null,
          fileUrl: "/api/v1/media/assets/asset-1/file",
          mimeType: "image/webp",
          demo: false,
          createdAt: "2026-08-04T00:00:00.000Z",
        },
      })),
    })
    expect(done.ok && done.status).toBe("done")
    if (done.ok) expect(done.asset?.fileUrl).toBe("/api/v1/media/assets/asset-1/file")

    const failed = await getMediaJob("media-2", {
      apiBaseUrl: "",
      fetch: async () => new Response(JSON.stringify({ ok: true, status: "failed", error: "AIVO 生成限流，请稍后重试" })),
    })
    expect(failed.ok && failed.status).toBe("failed")
    if (failed.ok) expect(failed.error).toContain("限流")
  })

  it("encodes job ids when polling", async () => {
    const calls: string[] = []
    await getMediaJob("media/odd id", {
      apiBaseUrl: "",
      fetch: async (url) => {
        calls.push(String(url))
        return new Response(JSON.stringify({ ok: true, status: "pending" }))
      },
    })
    expect(calls[0]).toBe("/api/v1/media/jobs/media%2Fodd%20id")
  })

  it("lists assets with GET and returns the mapped rows", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await listMediaAssets({
      apiBaseUrl: "",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} })
        return new Response(JSON.stringify({
          ok: true,
          assets: [{
            id: "asset-1",
            type: "copy",
            title: "德国·采购负责人·营销文案",
            prompt: "…",
            market: "德国",
            channel: "email",
            role: "采购负责人",
            status: "draft",
            textContent: "Sehr geehrte Damen und Herren,",
            mimeType: null,
            demo: true,
            createdAt: "2026-08-04T00:00:00.000Z",
          }],
        }))
      },
    })

    expect(calls[0]?.url).toBe("/api/v1/media/assets")
    expect(calls[0]?.init.method).toBe("GET")
    expect(result.ok && result.assets[0]?.demo).toBe(true)
    expect(result.ok && result.assets[0]?.textContent).toContain("Sehr geehrte")
  })
})
