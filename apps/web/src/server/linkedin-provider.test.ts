import { describe, expect, it } from "vitest"
import {
  createLinkedInProvider,
  LinkedInProviderError,
  normalizeLinkedInProfile,
} from "./linkedin-provider"

const PROFILE_PAYLOAD = {
  public_id: "morgan-chen",
  full_name: "Morgan Chen",
  headline: "Procurement Manager at AutoParts Co",
  title: "Procurement Manager",
  company_name: "AutoParts Co",
  about: "Buying interior parts.",
  location: "Detroit, Michigan",
  profile_url: "https://www.linkedin.com/in/morgan-chen",
}

function liveProvider(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return createLinkedInProvider({
    env: { LINKEDIN_PROVIDER: "live", LINKEDIN_SIDECAR_URL: "http://127.0.0.1:8100" },
    fetch: (url, init) => Promise.resolve(handler(String(url), init)),
    now: () => "2026-08-03T00:00:00.000Z",
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

describe("normalizeLinkedInProfile", () => {
  it("maps snake_case sidecar payloads to camelCase", () => {
    expect(normalizeLinkedInProfile(PROFILE_PAYLOAD)).toEqual({
      publicId: "morgan-chen",
      fullName: "Morgan Chen",
      headline: "Procurement Manager at AutoParts Co",
      title: "Procurement Manager",
      companyName: "AutoParts Co",
      about: "Buying interior parts.",
      location: "Detroit, Michigan",
      profileUrl: "https://www.linkedin.com/in/morgan-chen",
    })
  })
})

describe("mock provider", () => {
  it("returns fixture data without any fetch", async () => {
    const provider = createLinkedInProvider({ env: {}, now: () => "2026-08-03T00:00:00.000Z" })
    expect(provider.mode).toBe("mock")
    const profile = await provider.getProfile("morgan-chen")
    expect(profile.fullName).toBe("Morgan Chen")
    const conversations = await provider.listConversations()
    expect(conversations.length).toBeGreaterThan(0)
    const people = await provider.searchPeople({ keywords: "buyer", limit: 2 })
    expect(people[0]?.profileUrl).toContain("linkedin.com/in/")
  })
})

describe("live provider", () => {
  it("calls the sidecar and normalizes the profile", async () => {
    const provider = liveProvider((url) => {
      expect(url).toBe("http://127.0.0.1:8100/profile?ref=morgan-chen")
      return jsonResponse(PROFILE_PAYLOAD)
    })
    const profile = await provider.getProfile("morgan-chen")
    expect(profile.companyName).toBe("AutoParts Co")
  })

  it("maps sidecar error categories to LinkedInProviderError", async () => {
    const provider = liveProvider(() =>
      jsonResponse({ error: { category: "challenge_required", message: "challenge" } }, 409))
    const error = await provider.getProfile("x").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LinkedInProviderError)
    expect((error as LinkedInProviderError).category).toBe("challenge_required")
  })

  it("reports provider_unavailable when the sidecar is unreachable (no mock fallback)", async () => {
    const provider = createLinkedInProvider({
      env: { LINKEDIN_PROVIDER: "live", LINKEDIN_SIDECAR_URL: "http://127.0.0.1:8100" },
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      now: () => "2026-08-03T00:00:00.000Z",
    })
    const error = await provider.listConversations().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LinkedInProviderError)
    expect((error as LinkedInProviderError).category).toBe("provider_unavailable")
  })

  it("sends messages through the sidecar", async () => {
    let seenBody = ""
    const provider = liveProvider((url, init) => {
      expect(url).toBe("http://127.0.0.1:8100/messages")
      seenBody = String(init?.body ?? "")
      return jsonResponse({ message_id: "m1", sent_at: "2026-08-03T01:00:00Z" })
    })
    const result = await provider.sendMessage({ profileRef: "morgan-chen", text: "您好" })
    expect(result.messageId).toBe("m1")
    expect(JSON.parse(seenBody)).toEqual({ profile_ref: "morgan-chen", text: "您好" })
  })
})
