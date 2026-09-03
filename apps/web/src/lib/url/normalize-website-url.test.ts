import { describe, expect, it } from "vitest"

import { normalizeWebsiteUrl } from "./normalize-website-url"

describe("normalizeWebsiteUrl", () => {
  it.each([
    ["example.com", "https://example.com"],
    ["www.example.com", "https://www.example.com"],
    ["example.com/catalog", "https://example.com/catalog"],
    ["http://example.com", "http://example.com"],
    ["https://example.com/path", "https://example.com/path"],
  ])("normalizes %s to an absolute HTTP(S) URL", (input, expected) => {
    expect(normalizeWebsiteUrl(input)).toBe(expected)
  })

  it.each(["javascript:alert(1)", "data:text/plain,no", "file:///tmp/no", "localhost", "not-a-domain"])(
    "rejects unsafe or dotless input %s",
    (input) => expect(normalizeWebsiteUrl(input)).toBeNull(),
  )
})
