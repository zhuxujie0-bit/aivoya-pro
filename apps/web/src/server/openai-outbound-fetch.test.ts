import { describe, expect, it, vi, afterEach } from "vitest"
import { createOutboundFetch, resolveOutboundProxyUrl } from "./openai-outbound-fetch"

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

function stubGlobalFetch() {
  const calls: string[] = []
  globalThis.fetch = ((input: unknown) => {
    calls.push(String(input))
    return Promise.resolve(new Response("{}", { status: 200 }))
  }) as typeof fetch
  return calls
}

describe("resolveOutboundProxyUrl", () => {
  it("prefers the dedicated OpenAI proxy over the generic one", () => {
    expect(resolveOutboundProxyUrl({
      OPENAI_IMAGE_PROXY_URL: "http://127.0.0.1:7897",
      HTTPS_PROXY: "http://127.0.0.1:1080",
    })).toBe("http://127.0.0.1:7897")
  })

  it("falls back to HTTPS_PROXY and treats blank values as unset", () => {
    expect(resolveOutboundProxyUrl({ HTTPS_PROXY: "http://127.0.0.1:1080" })).toBe("http://127.0.0.1:1080")
    expect(resolveOutboundProxyUrl({ OPENAI_IMAGE_PROXY_URL: "   " })).toBeUndefined()
    expect(resolveOutboundProxyUrl({})).toBeUndefined()
  })
})

describe("createOutboundFetch", () => {
  it("uses the global fetch untouched when no proxy is configured", async () => {
    const calls = stubGlobalFetch()
    const outbound = createOutboundFetch({})
    await outbound("https://api.openai.com/v1/chat/completions")
    expect(calls).toEqual(["https://api.openai.com/v1/chat/completions"])
  })

  it("keeps loopback and private targets off the proxy", async () => {
    const calls = stubGlobalFetch()
    const outbound = createOutboundFetch({ OPENAI_IMAGE_PROXY_URL: "http://127.0.0.1:7897" })
    // A ProxyAgent pointed at these would fail; the canonical API and the local
    // object storage must keep going out directly.
    await outbound("http://127.0.0.1:43326/api/v1/products")
    await outbound("http://localhost:9000/aivoya-dev/asset.pdf")
    await outbound("http://192.168.1.20/internal")
    expect(calls).toEqual([
      "http://127.0.0.1:43326/api/v1/products",
      "http://localhost:9000/aivoya-dev/asset.pdf",
      "http://192.168.1.20/internal",
    ])
  })

  it("does not route unparseable inputs through the proxy", async () => {
    const calls = stubGlobalFetch()
    const outbound = createOutboundFetch({ OPENAI_IMAGE_PROXY_URL: "http://127.0.0.1:7897" })
    await outbound("not-a-url")
    expect(calls).toEqual(["not-a-url"])
  })
})
