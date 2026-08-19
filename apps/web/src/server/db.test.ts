import { describe, expect, it } from "vitest"
import type { PrismaClient } from "@prisma/client"

import { createLazyPrismaClient, databaseUrlFromEnvironment } from "./db"

describe("lazy Prisma client", () => {
  it("uses the legacy Web database instead of the canonical PostgreSQL URL", () => {
    expect(databaseUrlFromEnvironment({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://canonical.example/aivoya",
      WEB_DATABASE_URL: "file:/opt/aivoya/shared/web.db",
    })).toBe("file:/opt/aivoya/shared/web.db")
  })

  it("does not pass the canonical PostgreSQL URL to libSQL in development", () => {
    expect(databaseUrlFromEnvironment({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://canonical.example/aivoya",
    })).toBe("file:./dev.db")
  })

  it("constructs one client for repeated production model and client property access", () => {
    let constructions = 0
    const company = { marker: "company" }
    const lead = { marker: "lead" }
    const client = { company, lead, $connect: async () => undefined } as unknown as PrismaClient
    const prisma = createLazyPrismaClient(() => {
      constructions += 1
      return client
    })

    expect(prisma.company).toBe(company)
    expect(prisma.lead).toBe(lead)
    expect(prisma.$connect).toBeTypeOf("function")
    expect(constructions).toBe(1)
  })

  it("fails closed for a missing production URL before constructing a client", () => {
    let constructions = 0
    const prisma = createLazyPrismaClient(() => {
      const url = databaseUrlFromEnvironment({ NODE_ENV: "production" })
      constructions += 1
      return { company: { url } } as unknown as PrismaClient
    })

    expect(() => prisma.company).toThrow("Production requires WEB_DATABASE_URL for Prisma")
    expect(constructions).toBe(0)
  })
})
