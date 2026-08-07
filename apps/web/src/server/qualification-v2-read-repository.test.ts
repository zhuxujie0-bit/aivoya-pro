import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

import { afterEach, describe, expect, it } from "vitest"

import { createPrismaClient } from "./db"
import { readOnlyLegacyUrl } from "./qualification-v2-historical-cli"
import { createQualificationV2LegacyReadRepository } from "./qualification-v2-read-repository"

const clients: Array<ReturnType<typeof createPrismaClient>> = []

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.$disconnect()))
})

describe("Qualification V2 legacy read repository", () => {
  it("assembles tenant-scoped legacy records and preserves suppression provenance without writing", async () => {
    const directory = mkdtempSync(join(tmpdir(), "qualification-v2-read-"))
    const databasePath = join(directory, "legacy.db")
    const database = new DatabaseSync(databasePath)
    applyMigrations(database)
    seedBuyer(database, "tenant-a", "lead-a", "company-a", "contact-a", "buyer@example.com")
    seedBuyer(database, "tenant-b", "lead-b", "company-b", "contact-b", "other@example.com")
    database.prepare("INSERT INTO SuppressionEntry (id, tenantId, email, reason, createdAt) VALUES (?, ?, ?, ?, ?)")
      .run("sup-a", "tenant-a", "buyer@example.com", "complaint", "2026-07-01T00:00:00.000Z")
    const before = tableCounts(database)
    database.close()

    const client = createPrismaClient(readOnlyLegacyUrl(`file:${databasePath}`))
    clients.push(client)
    const repository = createQualificationV2LegacyReadRepository(client)
    const records = await repository.listBuyers({ tenantId: "tenant-a", limit: 10 })

    expect(records).toHaveLength(1)
    expect(records[0]?.buyer.buyerId).toBe("lead-a")
    expect(records[0]?.buyer.company.name?.value).toBe("Acme Imports")
    expect(records[0]?.buyer.contact?.emailVerification?.value).toBe("verified")
    expect(records[0]?.buyer.legacy?.searchLead?.priority).toBe(84)
    expect(records[0]?.buyer.legacy?.crm?.priority).toBe(81)
    expect(records[0]?.buyer.suppression).toEqual([
      { kind: "complaint", channel: "email", evidenceKey: "suppression:sup-a" },
    ])
    expect(records[0]?.evidence.find(({ key }) => key === "suppression:sup-a")).toMatchObject({
      legacyId: "sup-a",
      critical: true,
    })
    expect(records[0]?.evidence.find(({ key }) => key === "suppression:sup-a")).not.toHaveProperty("canonicalId")
    await expect(client.company.deleteMany({ where: { tenantId: "tenant-a" } })).rejects.toThrow()

    const verification = new DatabaseSync(databasePath, { readOnly: true })
    expect(tableCounts(verification)).toEqual(before)
    verification.close()
  })

  it("never falls back to another tenant when the requested buyer id exists elsewhere", async () => {
    const directory = mkdtempSync(join(tmpdir(), "qualification-v2-tenant-"))
    const databasePath = join(directory, "legacy.db")
    const database = new DatabaseSync(databasePath)
    applyMigrations(database)
    seedBuyer(database, "tenant-b", "lead-b", "company-b", "contact-b", "other@example.com")
    database.close()
    const client = createPrismaClient(`file:${databasePath}`)
    clients.push(client)

    await expect(createQualificationV2LegacyReadRepository(client).listBuyers({
      tenantId: "tenant-a",
      buyerId: "lead-b",
      limit: 1,
    })).resolves.toEqual([])
  })
})

function seedBuyer(database: DatabaseSync, tenantId: string, leadId: string, companyId: string, contactId: string, email: string): void {
  const now = "2026-07-15T00:00:00.000Z"
  database.prepare("INSERT INTO Company (id, tenantId, dedupKey, name, normalizedName, domain, country, category, verificationStatus, verificationSource, sourceIds, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(companyId, tenantId, companyId, "Acme Imports", "acme imports", "example.com", "US", "distributor", "verified", "outscraper", "[]", now, now)
  database.prepare("INSERT INTO Contact (id, tenantId, dedupKey, companyId, fullName, title, email, verificationStatus, verificationSource, verificationCheckedAt, sourceIds, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(contactId, tenantId, contactId, companyId, "Pat Buyer", "Procurement Director", email, "verified", "zerobounce", now, '["apollo"]', now, now)
  database.prepare("INSERT INTO Lead (id, tenantId, dedupKey, companyId, contactId, stage, sourceIds, evidenceIds, scores, verificationStatus, currentCredibilityScore, currentMaturityScore, currentPriorityScore, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(leadId, tenantId, leadId, companyId, contactId, "qualified", "[]", "[]", JSON.stringify({ credibility: 80, maturity: 72, priority: 84, reasons: ["legacy directional"] }), "verified", 79, 70, 81, now, now)
}

function applyMigrations(database: DatabaseSync): void {
  const root = join(process.cwd(), "prisma", "migrations")
  for (const directory of readdirSync(root).filter((entry) => statSync(join(root, entry)).isDirectory()).sort()) {
    database.exec(readFileSync(join(root, directory, "migration.sql"), "utf8"))
  }
}

function tableCounts(database: DatabaseSync): Record<string, number> {
  const tables = ["Lead", "Company", "Contact", "LeadEvidence", "SuppressionEntry", "UnsubscribeEvent", "InteractionEvent", "SendAttempt"]
  return Object.fromEntries(tables.map((table) => [table, Number((database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count)]))
}
