import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { createPrismaEmailRepository } from "./email-prisma-repository"
import { AccountProviderConflictError } from "./linkedin-api"

describe("Prisma email repository channel account guard", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-email-repo-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const client = createClient({ url: databaseUrl })
    const baseline = await readFile("prisma/migrations/20260723063040_init_task4/migration.sql", "utf8")
    const inbound = await readFile("prisma/migrations/20260729090000_inbound_email_unibox/migration.sql", "utf8")
    await client.executeMultiple(`${baseline}\n${inbound}`)
    client.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  function smtpInput(email: string) {
    return {
      provider: "custom-smtp",
      email,
      displayName: "Sales",
      authMode: "smtp",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      imapHost: "imap.example.com",
      imapPort: 993,
      security: "ssl",
      username: email,
      encryptedSecret: "encrypted",
      dailyLimit: 40,
      minDelayMinutes: 6,
      replySyncEnabled: true,
      lastTestAt: new Date("2026-08-03T00:00:00Z"),
    }
  }

  it("refuses to overwrite a linkedin channel account with the same email", async () => {
    await prisma.channelAccount.create({
      data: {
        tenantId: "default",
        provider: "linkedin",
        email: "shared@example.com",
        username: "shared@example.com",
        encryptedSecret: "encrypted",
      },
    })
    const repository = createPrismaEmailRepository(prisma)

    await expect(repository.upsertChannelAccount("default", smtpInput("shared@example.com")))
      .rejects.toThrow(AccountProviderConflictError)
    await expect(repository.upsertChannelAccount("default", smtpInput("shared@example.com")))
      .rejects.toThrow("该邮箱已用于 LinkedIn 触达通道，请使用其他邮箱。")
    const row = await prisma.channelAccount.findFirst({ where: { email: "shared@example.com" } })
    expect(row?.provider).toBe("linkedin")
  })

  it("still upserts non-linkedin accounts with the same email", async () => {
    const repository = createPrismaEmailRepository(prisma)
    const created = await repository.upsertChannelAccount("default", smtpInput("sales@example.com"))
    expect(created.provider).toBe("custom-smtp")

    const updated = await repository.upsertChannelAccount("default", {
      ...smtpInput("sales@example.com"),
      displayName: "Sales Two",
    })
    expect(updated.id).toBe(created.id)
    expect(updated.displayName).toBe("Sales Two")
    expect(await prisma.channelAccount.count({ where: { email: "sales@example.com" } })).toBe(1)
  })
})
