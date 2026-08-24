import { describe, expect, it } from "vitest"
import type { PrismaClient } from "@prisma/client"

import { createLazyPrismaClient, databaseUrlFromEnvironment } from "./db"

describe("lazy Prisma client", () => {
  it("uses the canonical PostgreSQL URL for the Web runtime", () => {
    expect(databaseUrlFromEnvironment({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://canonical.example/aivoya",
    })).toBe("postgresql://canonical.example/aivoya")
  })

  it("accepts the optional Web variable only when it is PostgreSQL", () => {
    expect(databaseUrlFromEnvironment({
      NODE_ENV: "production",
      WEB_DATABASE_URL: "postgresql://web.example/aivoya",
    })).toBe("postgresql://web.example/aivoya")
  })

  it("rejects SQLite URLs", () => {
    expect(() => databaseUrlFromEnvironment({
      NODE_ENV: "development",
      DATABASE_URL: "file:./dev.db",
    })).toThrow("DATABASE_URL must use a PostgreSQL URL")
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
