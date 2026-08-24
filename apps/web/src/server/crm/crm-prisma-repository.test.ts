import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { resolveAcceptedEmailIdentity } from "./email-identity-resolution"
import { createPrismaCrmRepository } from "./crm-prisma-repository"

describe("Prisma CRM identity repository", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-crm-identity-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const migrationClient = createClient({ url: databaseUrl })
    const baseline = await readFile("prisma/migrations/20260723063040_init_task4/migration.sql", "utf8")
    const inbound = await readFile("prisma/migrations/20260729090000_inbound_email_unibox/migration.sql", "utf8")
    const whatsapp = await readFile("prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql", "utf8")
    const crm = await readFile("prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql", "utf8")
    const hardening = await readFile("prisma/migrations/20260731110000_whatsapp_worker_hardening/migration.sql", "utf8")
    const sendJournal = await readFile("prisma/migrations/20260731123000_whatsapp_send_journal/migration.sql", "utf8")
    const emailIdempotency = await readFile("prisma/migrations/20260731130000_email_send_idempotency/migration.sql", "utf8")
    const authenticationSafety = await readFile("prisma/migrations/20260804090000_whatsapp_authentication_safety/migration.sql", "utf8")
    const manualAudit = await readFile("prisma/migrations/20260804143000_manual_customer_audit/migration.sql", "utf8")
    const companySocialLinks = await readFile("prisma/migrations/20260824120000_company_social_links/migration.sql", "utf8")
    await migrationClient.executeMultiple(`${baseline}\n${inbound}\n${whatsapp}\n${crm}\n${hardening}\n${sendJournal}\n${emailIdempotency}\n${authenticationSafety}\n${manualAudit}\n${companySocialLinks}`)
    migrationClient.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it("normalizes exact email matches, scopes them by tenant, and refuses duplicates", async () => {
    await company(prisma, "tenant-exact", "company-exact-a")
    await company(prisma, "tenant-exact", "company-exact-b")
    await company(prisma, "tenant-other", "company-other")
    await contact(prisma, "tenant-exact", "contact-exact-a", "company-exact-a", " Buyer@Example.COM ")
    await contact(prisma, "tenant-exact", "contact-exact-b", "company-exact-b", "buyer@example.com")
    await contact(prisma, "tenant-other", "contact-other", "company-other", "buyer@example.com")
    await lead(prisma, "tenant-exact", "lead-exact-a", "company-exact-a", "contact-exact-a")
    await lead(prisma, "tenant-exact", "lead-exact-b", "company-exact-b", "contact-exact-b")
    await lead(prisma, "tenant-other", "lead-other", "company-other", "contact-other")
    await conversation(prisma, "tenant-exact", "conversation-exact")

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-exact",
      conversationId: "conversation-exact",
      senderEmail: "buyer@example.com",
      senderName: "Buyer",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "duplicate_exact_email",
      possibleMatches: [
        { contactId: "contact-exact-a", leadId: "lead-exact-a" },
        { contactId: "contact-exact-b", leadId: "lead-exact-b" },
      ],
    })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-exact" },
      select: { leadId: true, leadLinkStatus: true },
    })).resolves.toEqual({ leadId: null, leadLinkStatus: "ambiguous" })
  })

  it("does not link a tenant Contact whose Lead points at a different Company", async () => {
    await company(prisma, "tenant-conflict", "company-contact")
    await company(prisma, "tenant-conflict", "company-lead")
    await contact(
      prisma,
      "tenant-conflict",
      "contact-conflict",
      "company-contact",
      "conflict@example.com",
    )
    await lead(
      prisma,
      "tenant-conflict",
      "lead-conflict",
      "company-lead",
      "contact-conflict",
    )
    await conversation(prisma, "tenant-conflict", "conversation-conflict")

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-conflict",
      conversationId: "conversation-conflict",
      senderEmail: "conflict@example.com",
      senderName: "Conflict",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: [{
        contactId: "contact-conflict",
        leadId: "lead-conflict",
      }],
    })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-conflict" },
      select: { leadId: true, leadLinkStatus: true },
    })).resolves.toEqual({ leadId: null, leadLinkStatus: "ambiguous" })
  })

  it("does not trust an existing conversation Lead with conflicting Contact ownership", async () => {
    await company(prisma, "tenant-link-conflict", "company-linked-contact")
    await company(prisma, "tenant-link-conflict", "company-linked-lead")
    await contact(
      prisma,
      "tenant-link-conflict",
      "contact-linked-conflict",
      "company-linked-contact",
      null,
    )
    await lead(
      prisma,
      "tenant-link-conflict",
      "lead-linked-conflict",
      "company-linked-lead",
      "contact-linked-conflict",
    )
    await conversation(prisma, "tenant-link-conflict", "conversation-link-conflict", {
      leadId: "lead-linked-conflict",
    })

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-link-conflict",
      conversationId: "conversation-link-conflict",
      senderEmail: "reply@example.com",
      senderName: "Reply",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: [{ leadId: "lead-linked-conflict" }],
    })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-link-conflict" },
      select: { leadId: true, leadLinkStatus: true },
    })).resolves.toEqual({
      leadId: "lead-linked-conflict",
      leadLinkStatus: "ambiguous",
    })
  })

  it("marks mixed valid and foreign tenant-owned campaign Lead IDs ambiguous", async () => {
    await company(prisma, "tenant-link", "company-link")
    await company(prisma, "tenant-link-other", "company-link-other")
    await contact(prisma, "tenant-link", "contact-link", "company-link", null)
    await contact(prisma, "tenant-link-other", "contact-link-other", "company-link-other", null)
    await lead(prisma, "tenant-link", "lead-link", "company-link", "contact-link")
    await lead(prisma, "tenant-link-other", "lead-link-other", "company-link-other", "contact-link-other")
    await prisma.campaign.create({
      data: { id: "campaign-link", tenantId: "tenant-link", name: "Tenant campaign" },
    })
    await prisma.campaignAudience.createMany({
      data: [
        { id: "audience-link", tenantId: "tenant-link", campaignId: "campaign-link", leadId: "lead-link" },
        { id: "audience-other", tenantId: "tenant-link", campaignId: "campaign-link", leadId: "lead-link-other" },
      ],
    })
    await conversation(prisma, "tenant-link", "conversation-link", { campaignId: "campaign-link" })

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-link",
      conversationId: "conversation-link",
      senderEmail: "reply@unverified.example",
      senderName: "Campaign buyer",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: expect.arrayContaining([
        expect.objectContaining({ basis: "existing_linkage", leadId: "lead-link" }),
        expect.objectContaining({ basis: "existing_linkage", leadId: "lead-link-other" }),
      ]),
    })
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-link" },
      select: { leadId: true, leadLinkStatus: true },
    })).resolves.toEqual({ leadId: null, leadLinkStatus: "ambiguous" })
  })

  it("rejects an edited deterministic Contact whose company or normalized email no longer matches", async () => {
    await company(prisma, "tenant-edited-contact", "company-edited-target", { verificationStatus: "verified" })
    await company(prisma, "tenant-edited-contact", "company-edited-other")
    await prisma.companyDomain.create({
      data: {
        tenantId: "tenant-edited-contact",
        companyId: "company-edited-target",
        domain: "edited.example",
        normalizedDomain: "edited.example",
        verificationStatus: "verified",
      },
    })
    await prisma.contact.create({
      data: {
        id: "contact-edited",
        tenantId: "tenant-edited-contact",
        dedupKey: "inbound-email:buyer@edited.example",
        companyId: "company-edited-other",
        fullName: "Edited",
        email: "changed@elsewhere.example",
        sourceIds: [],
      },
    })
    await conversation(prisma, "tenant-edited-contact", "conversation-edited-contact")

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-edited-contact",
      conversationId: "conversation-edited-contact",
      senderEmail: "buyer@edited.example",
      senderName: "Buyer",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: [{
        basis: "exact_email",
        companyId: "company-edited-other",
        contactId: "contact-edited",
      }],
    })
    await expect(prisma.company.count({
      where: { tenantId: "tenant-edited-contact", id: "company-edited-other" },
    })).resolves.toBe(1)
    await expect(prisma.contact.count({
      where: { tenantId: "tenant-edited-contact", id: "contact-edited" },
    })).resolves.toBe(1)
    expect(await prisma.lead.count({ where: { tenantId: "tenant-edited-contact" } })).toBe(0)
  })

  it("rejects a sole existing Lead whose company no longer matches its Contact", async () => {
    await company(prisma, "tenant-edited-lead", "company-contact-owner")
    await company(prisma, "tenant-edited-lead", "company-lead-owner")
    await contact(
      prisma,
      "tenant-edited-lead",
      "contact-edited-lead",
      "company-contact-owner",
      "buyer@lead-edit.example",
    )
    await lead(
      prisma,
      "tenant-edited-lead",
      "lead-edited-company",
      "company-lead-owner",
      "contact-edited-lead",
    )

    await expect(createPrismaCrmRepository(prisma).ensureLeadForContact({
      tenantId: "tenant-edited-lead",
      companyId: "company-contact-owner",
      contactId: "contact-edited-lead",
      normalizedEmail: "buyer@lead-edit.example",
    })).resolves.toMatchObject({ status: "conflict" })
  })

  it("creates an unverified Contact and Lead under one verified company domain", async () => {
    await company(prisma, "tenant-domain", "company-domain", { verificationStatus: "verified" })
    await prisma.companyDomain.create({
      data: {
        tenantId: "tenant-domain",
        companyId: "company-domain",
        domain: "Example.COM",
        normalizedDomain: "example.com",
        verificationStatus: "verified",
        verificationSource: "manual",
        verifiedAt: new Date("2026-07-30T00:00:00.000Z"),
      },
    })
    await conversation(prisma, "tenant-domain", "conversation-domain")

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-domain",
      conversationId: "conversation-domain",
      senderEmail: "new.buyer@example.com",
      senderName: "New Buyer",
      companyHint: "Untrusted signature company",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "linked",
      basis: "verified_domain",
      companyId: "company-domain",
    })
    await expect(prisma.contact.findUniqueOrThrow({
      where: { tenantId_dedupKey: { tenantId: "tenant-domain", dedupKey: "inbound-email:new.buyer@example.com" } },
      select: { companyId: true, fullName: true, email: true, verificationStatus: true, emailVerifiedAt: true },
    })).resolves.toEqual({
      companyId: "company-domain",
      fullName: "New Buyer",
      email: "new.buyer@example.com",
      verificationStatus: "unknown",
      emailVerifiedAt: null,
    })
    expect(await prisma.company.count({ where: { tenantId: "tenant-domain" } })).toBe(1)
  })

  it("treats a domain record that points outside the tenant as conflicting identity", async () => {
    await company(prisma, "tenant-domain-owner", "company-domain-cross")
    await prisma.companyDomain.create({
      data: {
        tenantId: "tenant-domain-cross",
        companyId: "company-domain-cross",
        domain: "cross.example",
        normalizedDomain: "cross.example",
        verificationStatus: "verified",
        verificationSource: "manual",
        verifiedAt: new Date("2026-07-30T00:00:00.000Z"),
      },
    })
    await conversation(prisma, "tenant-domain-cross", "conversation-domain-cross")

    const result = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-domain-cross",
      conversationId: "conversation-domain-cross",
      senderEmail: "buyer@cross.example",
      senderName: "Cross tenant",
    }, createPrismaCrmRepository(prisma))

    expect(result).toMatchObject({
      status: "ambiguous",
      reason: "conflicting_identity",
      possibleMatches: [{ companyId: "company-domain-cross" }],
    })
    expect(await prisma.contact.count({ where: { tenantId: "tenant-domain-cross" } })).toBe(0)
    expect(await prisma.lead.count({ where: { tenantId: "tenant-domain-cross" } })).toBe(0)
    await expect(prisma.conversation.findUniqueOrThrow({
      where: { id: "conversation-domain-cross" },
      select: { leadId: true, leadLinkStatus: true },
    })).resolves.toEqual({ leadId: null, leadLinkStatus: "ambiguous" })
  })

  it("creates one unverified CRM identity and domain record across concurrent retries", async () => {
    await conversation(prisma, "tenant-new", "conversation-new-a")
    await conversation(prisma, "tenant-new", "conversation-new-b")
    const repository = createPrismaCrmRepository(prisma)
    const request = (conversationId: string) => resolveAcceptedEmailIdentity({
      tenantId: "tenant-new",
      conversationId,
      senderEmail: "First.Buyer@New-Co.example",
      senderName: "First Buyer",
      companyHint: "New Co from signature",
    }, repository)

    const results = await Promise.all([
      request("conversation-new-a"),
      request("conversation-new-b"),
    ])

    expect(results).toEqual([
      expect.objectContaining({ status: "linked", leadId: expect.any(String) }),
      expect.objectContaining({ status: "linked", leadId: expect.any(String) }),
    ])
    expect(results[0]).toMatchObject({
      leadId: (results[1] as { leadId: string }).leadId,
      contactId: (results[1] as { contactId: string }).contactId,
      companyId: (results[1] as { companyId: string }).companyId,
    })
    for (const result of results) {
      const identity = result as { companyId: string; contactId: string; leadId: string }
      expect(identity.companyId).toMatch(/^crm-company-[0-9a-f]{64}$/)
      expect(identity.contactId).toMatch(/^crm-contact-[0-9a-f]{64}$/)
      expect(identity.leadId).toMatch(/^crm-lead-[0-9a-f]{64}$/)
      expect(new Set([identity.companyId, identity.contactId, identity.leadId]).size).toBe(3)
    }
    await conversation(prisma, "tenant-new-other", "conversation-new-other")
    const otherTenant = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-new-other",
      conversationId: "conversation-new-other",
      senderEmail: "First.Buyer@New-Co.example",
      senderName: "First Buyer",
    }, createPrismaCrmRepository(prisma))
    expect(otherTenant).toMatchObject({ status: "linked" })
    expect((otherTenant as { companyId: string }).companyId)
      .not.toBe((results[0] as { companyId: string }).companyId)
    expect(await prisma.company.count({ where: { tenantId: "tenant-new" } })).toBe(1)
    expect(await prisma.contact.count({ where: { tenantId: "tenant-new" } })).toBe(1)
    expect(await prisma.lead.count({ where: { tenantId: "tenant-new" } })).toBe(1)
    await expect(prisma.companyDomain.findMany({
      where: { tenantId: "tenant-new" },
      select: { normalizedDomain: true, verificationStatus: true, verificationSource: true, verifiedAt: true },
    })).resolves.toEqual([{
      normalizedDomain: "new-co.example",
      verificationStatus: "unverified",
      verificationSource: "inbound_sender_domain",
      verifiedAt: null,
    }])
    await expect(prisma.company.findFirstOrThrow({
      where: { tenantId: "tenant-new" },
      select: { name: true, verificationStatus: true, verificationSource: true, verificationCheckedAt: true },
    })).resolves.toEqual({
      name: "New Co from signature",
      verificationStatus: "unverified",
      verificationSource: "inbound_email",
      verificationCheckedAt: null,
    })
  })

  it("rolls back direct resolver CRM creation when a competing Lead wins the guarded link", async () => {
    await company(prisma, "tenant-direct-race", "company-direct-winner")
    await contact(
      prisma,
      "tenant-direct-race",
      "contact-direct-winner",
      "company-direct-winner",
      null,
    )
    await lead(
      prisma,
      "tenant-direct-race",
      "lead-direct-winner",
      "company-direct-winner",
      "contact-direct-winner",
    )
    await conversation(prisma, "tenant-direct-race", "conversation-direct-race")
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER inject_direct_competing_lead AFTER INSERT ON Contact
      WHEN NEW.tenantId = 'tenant-direct-race'
      BEGIN
        UPDATE Conversation SET leadId = 'lead-direct-winner'
        WHERE id = 'conversation-direct-race';
      END
    `)
    const before = await crmCounts(prisma, "tenant-direct-race")

    try {
      const result = await resolveAcceptedEmailIdentity({
        tenantId: "tenant-direct-race",
        conversationId: "conversation-direct-race",
        senderEmail: "buyer@direct-race.example",
        senderName: "Direct buyer",
      }, createPrismaCrmRepository(prisma))

      expect(result).toMatchObject({
        status: "ambiguous",
        reason: "conflicting_identity",
        possibleMatches: [{
          basis: "existing_linkage",
          leadId: "lead-direct-winner",
        }],
      })
      expect(await crmCounts(prisma, "tenant-direct-race")).toEqual(before)
      await expect(prisma.lead.count({
        where: { tenantId: "tenant-direct-race", id: "lead-direct-winner" },
      })).resolves.toBe(1)
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS inject_direct_competing_lead")
    }
  })

  it("keeps public mailbox senders in separate unverified companies without domain records", async () => {
    await conversation(prisma, "tenant-public", "conversation-public-a")
    await conversation(prisma, "tenant-public", "conversation-public-b")
    const repository = createPrismaCrmRepository(prisma)

    const first = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-public",
      conversationId: "conversation-public-a",
      senderEmail: "first@gmail.com",
      senderName: "First",
    }, repository)
    const second = await resolveAcceptedEmailIdentity({
      tenantId: "tenant-public",
      conversationId: "conversation-public-b",
      senderEmail: "second@gmail.com",
      senderName: "Second",
    }, repository)

    expect(first).toMatchObject({ status: "linked", basis: "created_unverified" })
    expect(second).toMatchObject({ status: "linked", basis: "created_unverified" })
    expect((first as { companyId: string }).companyId).not.toBe((second as { companyId: string }).companyId)
    expect(await prisma.company.count({ where: { tenantId: "tenant-public" } })).toBe(2)
    expect(await prisma.companyDomain.count({ where: { tenantId: "tenant-public" } })).toBe(0)
  })
})

async function company(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  overrides: { verificationStatus?: string } = {},
) {
  return prisma.company.create({
    data: {
      id,
      tenantId,
      dedupKey: id,
      name: id,
      normalizedName: id,
      verificationStatus: overrides.verificationStatus ?? "unknown",
      sourceIds: [],
    },
  })
}

async function contact(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  companyId: string,
  email: string | null,
) {
  return prisma.contact.create({
    data: {
      id,
      tenantId,
      dedupKey: id,
      companyId,
      fullName: id,
      email,
      sourceIds: [],
    },
  })
}

async function lead(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  companyId: string,
  contactId: string,
) {
  return prisma.lead.create({
    data: {
      id,
      tenantId,
      dedupKey: id,
      companyId,
      contactId,
      sourceIds: [],
      evidenceIds: [],
      scores: {},
    },
  })
}

async function conversation(
  prisma: PrismaClient,
  tenantId: string,
  id: string,
  overrides: { campaignId?: string; leadId?: string } = {},
) {
  return prisma.conversation.create({
    data: {
      id,
      tenantId,
      channel: "email",
      externalThreadId: `thread:${id}`,
      customerHandle: `${id}@example.test`,
      ...overrides,
    },
  })
}

async function crmCounts(prisma: PrismaClient, tenantId: string) {
  const [companies, contacts, leads, domains] = await Promise.all([
    prisma.company.count({ where: { tenantId } }),
    prisma.contact.count({ where: { tenantId } }),
    prisma.lead.count({ where: { tenantId } }),
    prisma.companyDomain.count({ where: { tenantId } }),
  ])
  return { companies, contacts, leads, domains }
}
