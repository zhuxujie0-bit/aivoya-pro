import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createPrismaLinkedInRepository, normalizeLinkedInUrl } from "./linkedin-prisma-repository"

describe("Prisma LinkedIn repository contact lookup", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-linkedin-repo-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const client = createClient({ url: databaseUrl })
    const baseline = await readFile("prisma/migrations/20260723063040_init_task4/migration.sql", "utf8")
    const inbound = await readFile("prisma/migrations/20260729090000_inbound_email_unibox/migration.sql", "utf8")
    await client.executeMultiple(`${baseline}\n${inbound}`)
    client.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })

    await prisma.company.create({
      data: {
        id: "company-1",
        tenantId: "default",
        dedupKey: "acme",
        name: "Acme",
        normalizedName: "acme",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "contact-1",
        tenantId: "default",
        dedupKey: "morgan-chen",
        companyId: "company-1",
        fullName: "Morgan Chen",
        linkedinUrl: "https://www.linkedin.com/in/morgan-chen",
        sourceIds: [],
      },
    })
    await prisma.contact.create({
      data: {
        id: "contact-2",
        tenantId: "default",
        dedupKey: "morgan-chen-2",
        companyId: "company-1",
        fullName: "Morgan Chen Jr",
        linkedinUrl: "https://www.linkedin.com/in/morgan-chen-2",
        sourceIds: [],
      },
    })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it("normalizeLinkedInUrl strips trailing slashes and lowercases", () => {
    expect(normalizeLinkedInUrl(" https://www.linkedin.com/in/Morgan-Chen/ "))
      .toBe("https://www.linkedin.com/in/morgan-chen")
  })

  it("finds a contact by exact url with or without trailing slash", async () => {
    const repository = createPrismaLinkedInRepository(prisma)
    const exact = await repository.findContactByLinkedInUrl("https://www.linkedin.com/in/morgan-chen")
    const trailingSlash = await repository.findContactByLinkedInUrl("https://www.linkedin.com/in/morgan-chen/")
    expect(exact?.id).toBe("contact-1")
    expect(trailingSlash?.id).toBe("contact-1")
  })

  it("does not substring-match a different contact sharing the public id prefix", async () => {
    const repository = createPrismaLinkedInRepository(prisma)
    // Old behavior: contains "morgan-chen" would ambiguously match contact-2 as well.
    const miss = await repository.findContactByLinkedInUrl("https://www.linkedin.com/in/morgan-chen-3")
    expect(miss).toBeNull()
    const hit = await repository.findContactByLinkedInUrl("https://www.linkedin.com/in/morgan-chen-2")
    expect(hit?.id).toBe("contact-2")
  })
})
