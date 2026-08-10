import { describe, expect, it } from "vitest"

import type { HistoricalQualificationReadRepository } from "@aivoya/buyer-qualification"

import {
  parseHistoricalQualificationCliArguments,
  readOnlyLegacyUrl,
  runQualificationV2HistoricalCommand,
} from "./qualification-v2-historical-cli"

describe("Qualification V2 historical CLI", () => {
  it("requires an explicit tenant, product, evaluation cutoff, and bounded buyer scope", () => {
    expect(() => parseHistoricalQualificationCliArguments(["--tenant", "tenant-a", "--product", "product-a", "--evaluated-at", "2026-08-07T00:00:00.000Z"]))
      .toThrow("BOUNDED_SCOPE_REQUIRED")
    expect(parseHistoricalQualificationCliArguments([
      "--tenant", "tenant-a", "--product", "product-a", "--profile-version", "profile/1",
      "--evaluated-at", "2026-08-07T00:00:00.000Z", "--limit", "5", "--format", "csv",
    ])).toEqual({
      tenantId: "tenant-a", productId: "product-a", profileVersion: "profile/1",
      evaluatedAt: "2026-08-07T00:00:00.000Z", limit: 5, format: "csv",
    })
  })

  it("restricts the legacy database URL to local SQLite files", () => {
    expect(readOnlyLegacyUrl("file:/tmp/legacy.db")).toBe("file:/tmp/legacy.db")
    expect(() => readOnlyLegacyUrl("postgresql://example")).toThrow("QUALIFICATION_LEGACY_DATABASE_URL_MUST_BE_FILE")
  })

  it("renders a JSON report through the service without persistence methods", async () => {
    const repository: HistoricalQualificationReadRepository = {
      async getProductProfile() { return null },
      async listBuyers() { throw new Error("must not list when product is missing") },
    }
    await expect(runQualificationV2HistoricalCommand({
      tenantId: "tenant-a",
      productId: "missing-product",
      evaluatedAt: "2026-08-07T00:00:00.000Z",
      buyerId: "lead-a",
      format: "json",
    }, repository)).rejects.toThrow("PRODUCT_NOT_FOUND")
  })
})
