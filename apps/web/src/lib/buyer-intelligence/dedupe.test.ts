import { describe, expect, it } from "vitest"

import { dedupeCompanies, dedupeContacts, normalizeCompanyName, normalizeDomain } from "./dedupe"

describe("buyer intelligence dedupe", () => {
  it("normalizes domains and legal suffixes", () => {
    expect(normalizeDomain("https://www.Example.com/path")).toBe("example.com")
    expect(normalizeCompanyName("ABC Industrial Supply, Inc.")).toBe("abc industrial supply")
  })

  it("dedupes companies by domain, alias, and provider identity without weak merges", () => {
    const result = dedupeCompanies([
      {
        id: "a",
        name: "ABC Industrial Supply Inc.",
        domain: "https://abcindustrial.example",
        aliases: ["ABC Industrial"],
        providerIdentities: [{ provider: "importyeti", id: "iy_1" }],
      },
      {
        id: "b",
        name: "ABC Industrial",
        domain: "abcindustrial.example",
        providerIdentities: [{ provider: "google", id: "kg_1" }],
      },
      { id: "c", name: "ABC Industrial Logistics" },
    ])

    expect(result.uniqueCompanies).toHaveLength(2)
    expect(result.duplicateGroups[0]?.duplicateIds).toEqual(["b"])
    expect(result.duplicateGroups[0]?.reason.code).toBe("domain")
    expect(result.possibleDuplicates.some((duplicate) => duplicate.right.id === "c")).toBe(true)
  })

  it("dedupes contacts by email, then LinkedIn, then name plus company", () => {
    const result = dedupeContacts([
      {
        id: "a",
        fullName: "Maria Chen",
        email: "Maria@Example.com",
        companyDomain: "abcindustrial.example",
      },
      {
        id: "b",
        firstName: "Maria",
        lastName: "Chen",
        email: "maria@example.com",
        linkedinUrl: "https://linkedin.com/in/maria-chen",
        companyDomain: "abcindustrial.example",
      },
      {
        id: "c",
        fullName: "Maria Chen",
        companyDomain: "different.example",
      },
    ])

    expect(result.uniqueContacts).toHaveLength(2)
    expect(result.duplicateGroups[0]?.reason.code).toBe("email")
  })
})
