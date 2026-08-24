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
    const whatsapp = await readFile("prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql", "utf8")
    const crm = await readFile("prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql", "utf8")
    const hardening = await readFile("prisma/migrations/20260731110000_whatsapp_worker_hardening/migration.sql", "utf8")
    const sendJournal = await readFile("prisma/migrations/20260731123000_whatsapp_send_journal/migration.sql", "utf8")
    const companySocialLinks = await readFile("prisma/migrations/20260824120000_company_social_links/migration.sql", "utf8")
    await client.executeMultiple(`${baseline}\n${inbound}\n${whatsapp}\n${crm}\n${hardening}\n${sendJournal}\n${companySocialLinks}`)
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

  it("updates a synchronized LinkedIn thread without creating a duplicate on the consolidated schema", async () => {
    const repository = createPrismaLinkedInRepository(prisma)
    const input = {
      tenantId: "default",
      externalThreadId: "linkedin-thread-1",
      customerName: "Morgan Chen",
      customerHandle: "https://www.linkedin.com/in/morgan-chen",
      preview: "Hello",
      subject: "LinkedIn 会话",
      lastMessageAt: new Date("2026-08-04T00:00:00.000Z"),
    }

    const first = await repository.upsertLinkedInConversation(input)
    const second = await repository.upsertLinkedInConversation({ ...input, preview: "Updated" })

    expect(second.id).toBe(first.id)
    expect(await prisma.conversation.count({
      where: { tenantId: "default", channel: "linkedin", externalThreadId: input.externalThreadId },
    })).toBe(1)
    await expect(prisma.conversation.findUnique({ where: { id: first.id } }))
      .resolves.toMatchObject({ preview: "Updated" })
  })

  it("persists message attachments once and returns the inserted message id", async () => {
    const repository = createPrismaLinkedInRepository(prisma)
    const conversation = await repository.upsertLinkedInConversation({
      tenantId: "default",
      externalThreadId: "linkedin-thread-media",
      customerName: "Morgan Chen",
      customerHandle: "https://www.linkedin.com/in/morgan-chen",
      preview: "请看附件",
      subject: "LinkedIn 会话",
      lastMessageAt: new Date("2026-08-04T00:00:00.000Z"),
    })
    const messageId = await repository.insertLinkedInMessageIfNew({
      tenantId: "default",
      conversationId: conversation.id,
      direction: "incoming",
      fromName: "Morgan Chen",
      toHandle: "https://www.linkedin.com/in/morgan-chen",
      text: "请看附件",
      providerMessageId: "EVT_MEDIA",
      sentAt: new Date("2026-08-04T00:00:00.000Z"),
    })
    expect(typeof messageId).toBe("string")

    const attachments = [{
      fileName: "linkedin-photo.png",
      mimeType: "image/png",
      size: 3,
      storagePath: "abc/linkedin-photo.png",
    }]
    await expect(repository.insertLinkedInAttachments({ tenantId: "default", messageId: messageId!, attachments }))
      .resolves.toBe(1)
    // Re-sync must not duplicate attachment rows.
    await expect(repository.insertLinkedInAttachments({ tenantId: "default", messageId: messageId!, attachments }))
      .resolves.toBe(0)
    await expect(prisma.attachment.count({ where: { messageId: messageId! } })).resolves.toBe(1)

    // The same provider message id is deduped and reports no insert.
    await expect(repository.insertLinkedInMessageIfNew({
      tenantId: "default",
      conversationId: conversation.id,
      direction: "incoming",
      fromName: "Morgan Chen",
      toHandle: "https://www.linkedin.com/in/morgan-chen",
      text: "请看附件",
      providerMessageId: "EVT_MEDIA",
      sentAt: new Date("2026-08-04T00:00:00.000Z"),
    })).resolves.toBeNull()
  })
})
