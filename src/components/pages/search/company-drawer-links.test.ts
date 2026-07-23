import { describe, expect, it } from "vitest"

import { extractLinkedInUrl, linkedinSearchUrl, normalizeExternalUrl } from "./company-drawer-links"

describe("company drawer external links", () => {
  it("normalizes websites into safe external links", () => {
    expect(normalizeExternalUrl("example.com")).toBe("https://example.com")
    expect(normalizeExternalUrl("https://example.com/path")).toBe("https://example.com/path")
    expect(normalizeExternalUrl("mailto:test@example.com")).toBeNull()
    expect(normalizeExternalUrl("官网待确认")).toBeNull()
  })

  it("extracts LinkedIn profile links from provider contact text", () => {
    expect(extractLinkedInUrl("LinkedIn: http://www.linkedin.com/in/drew-mccurry-128236141")).toBe("http://www.linkedin.com/in/drew-mccurry-128236141")
    expect(extractLinkedInUrl("Hi Drew, open to connecting?")).toBeNull()
  })

  it("builds a manual LinkedIn search link when no profile URL exists", () => {
    expect(linkedinSearchUrl({ name: "Drew McCurry", company: "Middleton Heat & Air" }))
      .toBe("https://www.linkedin.com/search/results/people/?keywords=Drew%20McCurry%20Middleton%20Heat%20%26%20Air")
  })
})
