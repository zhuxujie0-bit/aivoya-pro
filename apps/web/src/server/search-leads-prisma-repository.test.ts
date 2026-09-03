import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  createPrismaSearchLeadsRepositoryFactory,
} from "./search-leads-prisma-repository"
import type {
  CompanyRecord,
  ContactRecord,
  LeadEvidence,
  LeadRecord,
  SaveManualCustomerInput,
  SearchLeadResult,
  SearchLeadsRepository,
} from "./search-leads-api"

const migrationRoot = fileURLToPath(new URL("../../prisma/migrations", import.meta.url))
const migrationFiles = [
  join(migrationRoot, "20260723063040_init_task4/migration.sql"),
  join(migrationRoot, "20260729090000_inbound_email_unibox/migration.sql"),
  join(migrationRoot, "20260730120000_native_whatsapp_worker/migration.sql"),
  join(migrationRoot, "20260730154000_unibox_crm_scoring_filtering/migration.sql"),
  join(migrationRoot, "20260731110000_whatsapp_worker_hardening/migration.sql"),
  join(migrationRoot, "20260731123000_whatsapp_send_journal/migration.sql"),
  join(migrationRoot, "20260731130000_email_send_idempotency/migration.sql"),
  join(migrationRoot, "20260804090000_whatsapp_authentication_safety/migration.sql"),
]
const manualCustomerAuditMigration = join(
  migrationRoot,
  "20260804143000_manual_customer_audit/migration.sql",
)
const companyTradeSnapshotMigration = join(
  migrationRoot,
  "20260903180000_company_trade_snapshot/migration.sql",
)

describe("manual customer audit migration", () => {
  const temporaryDirectories: string[] = []
  const clients: PrismaClient[] = []

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.$disconnect()))
    await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  })

  it("preserves legacy leads while adding nullable createdByUserId and its tenant index", async () => {
    const databasePath = await createDatabase(temporaryDirectories)
    const database = new DatabaseSync(databasePath)
    applyMigrations(database, migrationFiles)
    database.prepare(`
      INSERT INTO "Lead" (
        "id", "tenantId", "dedupKey", "companyId", "stage", "sourceIds", "evidenceIds", "scores", "verificationStatus", "updatedAt"
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "legacy-lead",
      "tenant-a",
      "company-legacy:company",
      "company-legacy",
      "new",
      "[]",
      "[]",
      '{"credibility":0,"maturity":0,"priority":0,"reasons":[]}',
      "unknown",
      "2026-08-04T14:00:00.000Z",
    )
    applyMigrations(database, [manualCustomerAuditMigration])
    database.close()

    const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${databasePath}` }) })
    clients.push(prisma)

    expect(await prisma.lead.findUniqueOrThrow({ where: { id: "legacy-lead" } })).toMatchObject({
      createdByUserId: null,
    })
    expect(indexNames(new DatabaseSync(databasePath), "Lead")).toContain("Lead_tenantId_createdByUserId_idx")
  })

  it("adds nullable trade snapshot columns without changing existing companies", async () => {
    const databasePath = await createDatabase(temporaryDirectories)
    const database = new DatabaseSync(databasePath)
    database.exec(`CREATE TABLE "Company" (
      "id" TEXT PRIMARY KEY,
      "tenantId" TEXT NOT NULL,
      "dedupKey" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "normalizedName" TEXT NOT NULL,
      "sourceIds" JSON NOT NULL,
      "updatedAt" DATETIME NOT NULL
    )`)
    database.prepare(`INSERT INTO "Company"
      ("id", "tenantId", "dedupKey", "name", "normalizedName", "sourceIds", "updatedAt")
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run("company-legacy", "tenant-a", "legacy", "Legacy", "legacy", "[]", NOW)

    applyMigrations(database, [companyTradeSnapshotMigration])

    const company = database.prepare(`SELECT "tradeStats", "tradeCapturedAt" FROM "Company" WHERE id=?`).get("company-legacy")
    expect(company).toMatchObject({ tradeStats: null, tradeCapturedAt: null })
    database.close()
  })

  it("keeps tenant-scoped raw legacy jobs, sources, and expanded evidence reachable without duplicate writes", async () => {
    const databasePath = await createDatabase(temporaryDirectories)
    const database = new DatabaseSync(databasePath)
    applyMigrations(database, migrationFiles)
    for (const tenant of ["tenant-a", "tenant-b"]) {
      const suffix = tenant.at(-1)
      database.prepare(`INSERT INTO "SearchSource"
        ("id", "tenantId", "providerId", "operation", "mode", "status", "capturedAt", "license")
        VALUES (?, ?, 'legacy-provider', 'search', 'manual', 'completed', ?, 'legacy-license')`)
        .run(`legacy-source-${suffix}`, tenant, NOW)
      database.prepare(`INSERT INTO "Company"
        ("id", "tenantId", "dedupKey", "name", "normalizedName", "sourceIds", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(`legacy-company-${suffix}`, tenant, `legacy-company-${suffix}`, `Legacy ${suffix}`, `legacy ${suffix}`, JSON.stringify([`legacy-source-${suffix}`]), NOW)
      database.prepare(`INSERT INTO "Contact"
        ("id", "tenantId", "dedupKey", "companyId", "fullName", "verificationStatus", "sourceIds", "updatedAt")
        VALUES (?, ?, ?, ?, 'Legacy Contact', 'verified', ?, ?)`)
        .run(`legacy-contact-${suffix}`, tenant, `legacy-contact-${suffix}`, `legacy-company-${suffix}`, JSON.stringify([`legacy-source-${suffix}`]), NOW)
      database.prepare(`INSERT INTO "Lead"
        ("id", "tenantId", "dedupKey", "companyId", "contactId", "stage", "sourceIds", "evidenceIds", "scores", "verificationStatus", "updatedAt")
        VALUES (?, ?, ?, ?, ?, 'qualified', ?, ?, ?, 'verified', ?)`)
        .run(
          `legacy-lead-${suffix}`,
          tenant,
          `legacy-lead-${suffix}`,
          `legacy-company-${suffix}`,
          `legacy-contact-${suffix}`,
          JSON.stringify([`legacy-source-${suffix}`]),
          JSON.stringify([`legacy-evidence-${suffix}`]),
          JSON.stringify({ credibility: 9, maturity: 8, priority: 7, reasons: ["legacy"] }),
          NOW,
        )
      database.prepare(`INSERT INTO "LeadEvidence"
        ("id", "tenantId", "leadId", "companyId", "contactId", "providerId", "sourceId", "claim", "capturedAt", "confidence", "license")
        VALUES (?, ?, ?, ?, ?, 'legacy-provider', ?, 'Legacy claim', ?, 0.9, 'legacy-license')`)
        .run(
          `legacy-evidence-${suffix}`,
          tenant,
          `legacy-lead-${suffix}`,
          `legacy-company-${suffix}`,
          `legacy-contact-${suffix}`,
          `legacy-source-${suffix}`,
          NOW,
        )
      database.prepare(`INSERT INTO "SearchJob"
        ("id", "tenantId", "queryJson", "status", "cacheState", "resultCount", "sourceIds", "resultsJson", "createdAt", "completedAt")
        VALUES (?, ?, ?, 'completed', 'miss', 0, ?, '[]', ?, ?)`)
        .run(`legacy-job-${suffix}`, tenant, JSON.stringify({ query: `legacy-${suffix}` }), JSON.stringify([`legacy-source-${suffix}`]), NOW, NOW)
    }
    applyMigrations(database, [manualCustomerAuditMigration])
    database.close()

    const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${databasePath}` }) })
    clients.push(prisma)
    const factory = createPrismaSearchLeadsRepositoryFactory(prisma)
    const tenantA = factory.forTenant("tenant-a")
    const tenantB = factory.forTenant("tenant-b")

    expect(await tenantA.getJob("legacy-job-a")).toMatchObject({ id: "legacy-job-a", sourceIds: ["legacy-source-a"] })
    expect(await tenantA.getResults("legacy-job-a")).toEqual([])
    expect(await tenantA.getSource("legacy-source-a")).toMatchObject({ id: "legacy-source-a", providerId: "legacy-provider" })
    expect(await tenantA.getLead("legacy-lead-a")).toMatchObject({
      id: "legacy-lead-a",
      sourceIds: ["legacy-source-a"],
      evidence: [{ id: "legacy-evidence-a", sourceId: "legacy-source-a", providerId: "legacy-provider" }],
    })
    expect(await tenantA.getJob("legacy-job-b")).toBeNull()
    expect(await tenantA.getSource("legacy-source-b")).toBeNull()
    expect(await tenantA.getLead("legacy-lead-b")).toBeNull()
    expect(await tenantB.getJob("legacy-job-a")).toBeNull()

    await tenantA.appendSource({
      id: "legacy-source-a",
      providerId: "updated-provider",
      operation: "search",
      mode: "manual",
      status: "completed",
      capturedAt: NOW,
      license: "updated-license",
    })
    await tenantA.appendEvidence({
      id: "legacy-evidence-a",
      leadId: "legacy-lead-a",
      companyId: "legacy-company-a",
      contactId: "legacy-contact-a",
      providerId: "updated-provider",
      sourceId: "legacy-source-a",
      claim: "Updated claim",
      capturedAt: NOW,
      confidence: 1,
      license: "updated-license",
    })
    await tenantA.saveJob({
      id: "legacy-job-a",
      query: { query: "updated legacy", limit: 1 },
      status: "completed",
      cacheState: "search_cache_hit",
      resultCount: 0,
      sourceIds: ["legacy-source-a"],
      createdAt: NOW,
      completedAt: NOW,
    }, [])
    expect(await tenantA.getSource("legacy-source-a")).toMatchObject({ providerId: "updated-provider" })
    expect(await tenantA.getLead("legacy-lead-a")).toMatchObject({ evidence: [{ claim: "Updated claim" }] })
    expect(await tenantA.getJob("legacy-job-a")).toMatchObject({ cacheState: "search_cache_hit" })
    expect(await prisma.searchSource.count({ where: { tenantId: "tenant-a" } })).toBe(1)
    expect(await prisma.leadEvidence.count({ where: { tenantId: "tenant-a" } })).toBe(1)
    expect(await prisma.searchJob.count({ where: { tenantId: "tenant-a" } })).toBe(1)
  })
})

describe("company trade snapshot mapping", () => {
  it("round-trips and preserves slug and trade stats on sparse rediscovery", async () => {
    let stored: Record<string, unknown> | null = null
    const company = {
      findUnique: async () => stored,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        stored = { ...data, createdAt: new Date(NOW), updatedAt: new Date(NOW) }
        return stored
      },
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        stored = { ...stored, ...data, updatedAt: new Date(NOW) }
        return { count: 1 }
      },
      findFirstOrThrow: async () => stored,
    }
    const prisma = { company } as unknown as PrismaClient
    const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")

    const created = await repository.upsertCompany({
      ...companyInput("trade.example"),
      importYetiSlug: "trade-example",
      tradeStats: { shipments: 42, products: ["seat recliners"] },
      tradeCapturedAt: "2026-09-03T08:00:00.000Z",
    })
    const rediscovered = await repository.upsertCompany(companyInput("trade.example"))

    for (const result of [created, rediscovered]) {
      expect(result.company).toMatchObject({
        importYetiSlug: "trade-example",
        tradeStats: { shipments: 42, products: ["seat recliners"] },
        tradeCapturedAt: "2026-09-03T08:00:00.000Z",
      })
    }
  })
})

describe("tenant-scoped Prisma search leads repository", () => {
  const temporaryDirectories: string[] = []
  let prisma: PrismaClient

  beforeEach(async () => {
    const databasePath = await createDatabase(temporaryDirectories)
    const database = new DatabaseSync(databasePath)
    applyMigrations(database, [...migrationFiles, manualCustomerAuditMigration, companyTradeSnapshotMigration])
    database.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${databasePath}` }) })
  })

  afterEach(async () => {
    await prisma.$disconnect()
    await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  })

  it("isolates every search-leads persistence family by tenant", async () => {
    const factory = createPrismaSearchLeadsRepositoryFactory(prisma)
    const tenantA = factory.forTenant("tenant-a")
    const tenantB = factory.forTenant("tenant-b")

    const graph = await seedCompleteSearchAndLeadGraph(tenantA)

    expect(await tenantA.listLeads()).toEqual([
      expect.objectContaining({
        id: graph.lead.id,
        evidence: [expect.objectContaining(graph.evidence)],
      }),
    ])
    expect(await tenantB.listLeads()).toEqual([])
    expect(await tenantB.getLead(graph.lead.id)).toBeNull()
    expect(await tenantB.updateLeadStage(graph.lead.id, "qualified", NOW)).toBeNull()

    expect(await tenantA.getJob("job-a")).toMatchObject({ id: "job-a" })
    expect(await tenantB.getJob("job-a")).toBeNull()
    expect(await tenantB.getResults("job-a")).toEqual([])
    expect(await tenantB.getJobIdByIdempotencyKey("idempotency-a")).toBeNull()
    expect(await tenantB.getJobIdByCacheKey("cache-a")).toBeNull()

    expect(await tenantA.getSource("source-a")).toMatchObject({ id: "source-a" })
    expect(await tenantB.getSource("source-a")).toBeNull()
    expect((await tenantB.upsertCompany(companyInput("tenant-b.example"))).duplicate).toBe(false)
    expect((await tenantB.upsertContact(contactInput("company-b"))).duplicate).toBe(false)

    expect(await tenantB.listUsage()).toEqual([])
    expect(await tenantB.listStageHistory(graph.lead.id)).toEqual([])
    expect(await prisma.verificationResult.count({ where: { tenantId: "tenant-a", leadId: graph.lead.id } })).toBe(1)
    expect(await prisma.verificationResult.count({ where: { tenantId: "tenant-b", leadId: graph.lead.id } })).toBe(0)
    await expect(prisma.verificationResult.findUnique({ where: { id: JSON.stringify(["tenant-a", "verification-a"]) } }))
      .resolves.toMatchObject({ tenantId: "tenant-a", leadId: graph.lead.id })
    await expect(prisma.verificationResult.findUnique({ where: { id: JSON.stringify(["tenant-b", "verification-a"]) } }))
      .resolves.toBeNull()
    await expect(prisma.leadEvidence.findUnique({ where: { id: JSON.stringify(["tenant-a", "evidence-a"]) } }))
      .resolves.toMatchObject({ tenantId: "tenant-a", leadId: graph.lead.id })
    expect(await prisma.leadEvidence.count({ where: { tenantId: "tenant-b", id: JSON.stringify(["tenant-b", "evidence-a"]) } })).toBe(0)

    expect(await tenantA.updateLeadStage(graph.lead.id, "qualified", NOW)).toMatchObject({ stage: "qualified" })
    expect(await tenantA.listStageHistory(graph.lead.id)).toEqual([
      expect.objectContaining({ id: "stage-a", toStage: "qualified" }),
    ])
  })

  it("projects nullable audit attribution as undefined", async () => {
    const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
    const graph = await seedCompleteSearchAndLeadGraph(repository)

    expect((await repository.getLead(graph.lead.id))?.createdByUserId).toBe("sales-a")

    const withoutAttribution = await repository.upsertLead({
      companyId: graph.company.id,
      stage: "new",
      sourceIds: ["source-a"],
      evidenceIds: [],
      scores: { credibility: 1, maturity: 1, priority: 1, reasons: [] },
      verificationStatus: "unknown",
    })

    expect((await repository.getLead(withoutAttribution.lead.id))?.createdByUserId).toBeUndefined()
  })

  it("allows identical external persistence identifiers in different tenants", async () => {
    const factory = createPrismaSearchLeadsRepositoryFactory(prisma)
    const tenantA = factory.forTenant("tenant-a")
    const tenantB = factory.forTenant("tenant-b")

    const graphA = await seedCompleteSearchAndLeadGraph(tenantA)
    const graphB = await seedCompleteSearchAndLeadGraph(tenantB)

    expect(await tenantA.getJob("job-a")).toMatchObject({ id: "job-a" })
    expect(await tenantB.getJob("job-a")).toMatchObject({ id: "job-a" })
    expect(await tenantA.getSource("source-a")).toMatchObject({ id: "source-a" })
    expect(await tenantB.getSource("source-a")).toMatchObject({ id: "source-a" })
    expect(await tenantA.listUsage()).toEqual([expect.objectContaining({ id: "usage-a" })])
    expect(await tenantB.listUsage()).toEqual([expect.objectContaining({ id: "usage-a" })])
    expect(await tenantA.listStageHistory(graphA.lead.id)).toEqual([expect.objectContaining({ id: "stage-a" })])
    expect(await tenantB.listStageHistory(graphB.lead.id)).toEqual([expect.objectContaining({ id: "stage-a" })])
    expect(await prisma.verificationResult.count({ where: { tenantId: "tenant-a" } })).toBe(1)
    expect(await prisma.verificationResult.count({ where: { tenantId: "tenant-b" } })).toBe(1)
  })

  it("round-trips expanded evidence dates and optional fields", async () => {
    const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
    const graph = await seedCompleteSearchAndLeadGraph(repository)
    const evidence: LeadEvidence = {
      ...graph.evidence,
      observedAt: "2026-08-04T14:31:00.000Z",
    }
    await repository.appendEvidence(evidence)

    expect(await repository.getLead(graph.lead.id)).toMatchObject({
      id: graph.lead.id,
      evidence: [evidence],
    })
    expect(await repository.listLeads()).toEqual([
      expect.objectContaining({ id: graph.lead.id, evidence: [evidence] }),
    ])
  })

  it("keeps delimiter-ambiguous tenant and external identifiers independent", async () => {
    const factory = createPrismaSearchLeadsRepositoryFactory(prisma)
    const first = factory.forTenant("tenant:alpha")
    const second = factory.forTenant("tenant")
    const firstSource = {
      id: "beta:source",
      providerId: "first-provider",
      operation: "search",
      mode: "manual" as const,
      status: "completed" as const,
      capturedAt: NOW,
      license: "first",
    }
    const secondSource = {
      ...firstSource,
      id: "alpha:beta:source",
      providerId: "second-provider",
      license: "second",
    }

    await first.appendSource(firstSource)
    await second.appendSource(secondSource)

    expect(await first.getSource(firstSource.id)).toMatchObject(firstSource)
    expect(await second.getSource(secondSource.id)).toMatchObject(secondSource)
    expect(await prisma.searchSource.count()).toBe(2)
  })

  describe("manual customer transaction", () => {
    it("atomically creates one source, company, contact, evidence, and actor-attributed expanded lead", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const input = manualCustomerInput({ sourceId: "source-manual-one" })

      const result = await repository.saveManualCustomer(input)

      expect(result).toMatchObject({
        duplicate: false,
        lead: {
          companyId: expect.stringMatching(/^company-/),
          contactId: expect.stringMatching(/^contact-/),
          stage: "new",
          verificationStatus: "unknown",
          createdByUserId: "sales-a",
          sourceIds: ["source-manual-one"],
          evidenceIds: ["evidence-source-manual-one"],
          company: {
            name: "Nordwind Automotive GmbH",
            domain: "nordwind.example",
            website: "https://nordwind.example",
            sourceIds: ["source-manual-one"],
          },
          contact: {
            fullName: "Jan Becker",
            email: "jan@nordwind.example",
            verificationStatus: "unknown",
            sourceIds: ["source-manual-one"],
          },
          evidence: [{
            id: "evidence-source-manual-one",
            providerId: "manual",
            sourceId: "source-manual-one",
            confidence: 0.58,
            license: "User provided business contact; tenant is responsible for source permission.",
          }],
        },
      })
      expect(result.lead.evidence[0]).toMatchObject({
        leadId: result.lead.id,
        companyId: result.lead.company.id,
        contactId: result.lead.contact.id,
      })
      expect(await Promise.all([
        prisma.searchSource.count({ where: { tenantId: "tenant-a" } }),
        prisma.company.count({ where: { tenantId: "tenant-a" } }),
        prisma.contact.count({ where: { tenantId: "tenant-a" } }),
        prisma.leadEvidence.count({ where: { tenantId: "tenant-a" } }),
        prisma.lead.count({ where: { tenantId: "tenant-a" } }),
      ])).toEqual([1, 1, 1, 1, 1])
    })

    it("rolls back every manual customer row when the final lead write throws", async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "force_manual_lead_failure"
        BEFORE INSERT ON "Lead"
        BEGIN
          SELECT RAISE(ABORT, 'forced final Lead failure');
        END
      `)
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")

      await expect(repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-rollback" })))
        .rejects.toThrow()
      expect(await Promise.all([
        prisma.searchSource.count(),
        prisma.company.count(),
        prisma.contact.count(),
        prisma.leadEvidence.count(),
        prisma.lead.count(),
      ])).toEqual([0, 0, 0, 0, 0])
    })

    it("merges manual customer companies by normalized domain while retaining omitted fields", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-domain-one",
        company: {
          website: "https://www.Nordwind.Example/about",
          category: "Automotive",
          address: "First address",
        },
        contact: { email: "first@nordwind.example" },
      }))
      const second = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-domain-two",
        company: {
          name: "Nordwind Auto Group",
          website: "http://nordwind.example/contact",
          city: "Berlin",
        },
        contact: { fullName: "Petra Klein", email: "petra@nordwind.example" },
      }))

      expect(second.lead.company.id).toBe(first.lead.company.id)
      expect(second.lead.company).toMatchObject({
        name: "Nordwind Auto Group",
        domain: "nordwind.example",
        category: "Automotive",
        address: "First address",
        city: "Berlin",
        sourceIds: ["source-domain-one", "source-domain-two"],
      })
      expect(await prisma.company.count({ where: { tenantId: "tenant-a" } })).toBe(1)
    })

    it("merges domainless manual customer companies by normalized name and country", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-name-one",
        company: { name: "  Nordwind Automotive GmbH ", website: undefined, country: "Germany" },
        contact: { email: "first@nordwind.example" },
      }))
      const second = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-name-two",
        company: { name: "NORDWIND-Automotive GmbH", website: undefined, country: " germany " },
        contact: { fullName: "Petra Klein", email: "petra@nordwind.example" },
      }))

      expect(second.lead.company.id).toBe(first.lead.company.id)
      expect(await prisma.company.count({ where: { tenantId: "tenant-a" } })).toBe(1)
      expect(await prisma.contact.count({ where: { tenantId: "tenant-a" } })).toBe(2)
    })

    it("converges company and contact identities as optional identifiers are added and later omitted", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-incomplete",
        company: { website: undefined, country: undefined },
        contact: { email: undefined, phone: undefined },
      }))
      const completed = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-completed",
        contact: { phone: "49 30 555100" },
      }))
      const omittedAgain = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-omitted-again",
        company: { website: undefined, country: undefined },
        contact: { email: undefined, phone: undefined },
      }))

      expect([completed, omittedAgain].map((result) => result.duplicate)).toEqual([true, true])
      expect(new Set([first, completed, omittedAgain].map((result) => result.lead.company.id)).size).toBe(1)
      expect(new Set([first, completed, omittedAgain].map((result) => result.lead.contact.id)).size).toBe(1)
      expect(new Set([first, completed, omittedAgain].map((result) => result.lead.id)).size).toBe(1)
      expect(omittedAgain.lead.company.domain).toBe("nordwind.example")
      expect(omittedAgain.lead.contact.email).toBe("jan@nordwind.example")
      expect(await Promise.all([
        prisma.company.count({ where: { tenantId: "tenant-a" } }),
        prisma.contact.count({ where: { tenantId: "tenant-a" } }),
        prisma.lead.count({ where: { tenantId: "tenant-a" } }),
      ])).toEqual([1, 1, 1])
    })

    it("does not merge same-name fallback identities when both supplied countries or phones differ", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-distinct-one",
        company: { website: undefined, country: "Germany" },
        contact: { email: undefined, phone: "+49 30 111" },
      }))
      const second = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-distinct-two",
        company: { website: undefined, country: "Austria" },
        contact: { email: undefined, phone: "+43 1 222" },
      }))

      expect(second.duplicate).toBe(false)
      expect(second.lead.company.id).not.toBe(first.lead.company.id)
      expect(second.lead.contact.id).not.toBe(first.lead.contact.id)
      expect(await Promise.all([prisma.company.count(), prisma.contact.count(), prisma.lead.count()]))
        .toEqual([2, 2, 2])
    })

    it("converges an equivalent search or CSV graph while preserving its state and provenance", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      await repository.appendSource({
        id: "source-import",
        providerId: "csv",
        operation: "import",
        mode: "manual",
        status: "completed",
        capturedAt: NOW,
        license: "fixture",
      })
      const company = (await repository.upsertCompany({
        name: "Nordwind Automotive GmbH",
        normalizedName: "nordwind automotive gmbh",
        country: "Germany",
        phone: "+49 30 999",
        sourceIds: ["source-import"],
      })).company
      const contact = (await repository.upsertContact({
        companyId: company.id,
        fullName: "Jan Becker",
        phone: "+49 30 555 100",
        verificationStatus: "verified",
        sourceIds: ["source-import"],
      })).contact
      const importedLead = (await repository.upsertLead({
        companyId: company.id,
        contactId: contact.id,
        stage: "qualified",
        sourceIds: ["source-import"],
        evidenceIds: [],
        scores: { credibility: 88, maturity: 77, priority: 66, reasons: ["imported"] },
        verificationStatus: "verified",
        createdByUserId: "importer",
      })).lead

      const result = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-import-manual",
        company: { website: undefined },
        contact: { email: undefined, phone: "49 (30) 555-100" },
      }))

      expect(result).toMatchObject({
        duplicate: true,
        lead: {
          id: importedLead.id,
          company: { id: company.id, sourceIds: ["source-import", "source-import-manual"] },
          contact: {
            id: contact.id,
            verificationStatus: "verified",
            sourceIds: ["source-import", "source-import-manual"],
          },
          stage: "qualified",
          verificationStatus: "verified",
          createdByUserId: "importer",
          scores: { credibility: 88, maturity: 77, priority: 66, reasons: ["imported"] },
          sourceIds: ["source-import", "source-import-manual"],
        },
      })
      expect(await Promise.all([prisma.company.count(), prisma.contact.count(), prisma.lead.count()]))
        .toEqual([1, 1, 1])
    })

    it("fails atomically when optional identifiers bridge multiple company candidates", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      await repository.upsertCompany({
        ...companyInput("nordwind.example"),
        name: "Unrelated Domain Owner",
        normalizedName: "unrelated domain owner",
      })
      await repository.upsertCompany({
        ...companyInput("other.example"),
        name: "Nordwind Automotive GmbH",
        normalizedName: "nordwind automotive gmbh",
        country: "Germany",
      })

      await expect(repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-ambiguous" })))
        .rejects.toThrow("Manual customer identity is ambiguous")
      expect(await repository.getSource("source-ambiguous")).toBeNull()
      expect(await prisma.company.count({ where: { tenantId: "tenant-a" } })).toBe(2)
      expect(await prisma.contact.count({ where: { tenantId: "tenant-a" } })).toBe(0)
      expect(await prisma.lead.count({ where: { tenantId: "tenant-a" } })).toBe(0)
    })

    it("fails atomically when a missing phone makes multiple contact candidates compatible", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const company = (await repository.upsertCompany({
        name: "Nordwind Automotive GmbH",
        normalizedName: "nordwind automotive gmbh",
        domain: "nordwind.example",
        country: "Germany",
        sourceIds: ["source-a"],
      })).company
      await repository.upsertContact({
        companyId: company.id,
        fullName: "Jan Becker",
        verificationStatus: "unknown",
        sourceIds: ["source-a"],
      })
      await repository.upsertContact({
        companyId: company.id,
        fullName: "Jan Becker",
        phone: "+49 30 555 100",
        verificationStatus: "unknown",
        sourceIds: ["source-b"],
      })

      await expect(repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-contact-ambiguous",
        contact: { email: undefined, phone: "+49 30 555 100" },
      }))).rejects.toThrow("Manual customer identity is ambiguous")
      expect(await repository.getSource("source-contact-ambiguous")).toBeNull()
      expect(await prisma.contact.count({ where: { tenantId: "tenant-a" } })).toBe(2)
      expect(await prisma.lead.count({ where: { tenantId: "tenant-a" } })).toBe(0)
    })

    it("converges concurrent optional identifier completion", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-transition-base",
        company: { website: undefined, country: undefined },
        contact: { email: undefined, phone: undefined },
      }))

      const results = await Promise.all([
        repository.saveManualCustomer(manualCustomerInput({
          sourceId: "source-transition-race-one",
          contact: { phone: "+49 30 555 100" },
        })),
        repository.saveManualCustomer(manualCustomerInput({
          sourceId: "source-transition-race-two",
          contact: { phone: "+49 30 555 100" },
        })),
      ])

      expect(results.every((result) => result.duplicate)).toBe(true)
      expect(new Set([first, ...results].map((result) => result.lead.id)).size).toBe(1)
      expect(await Promise.all([
        prisma.searchSource.count({ where: { tenantId: "tenant-a" } }),
        prisma.company.count({ where: { tenantId: "tenant-a" } }),
        prisma.contact.count({ where: { tenantId: "tenant-a" } }),
        prisma.leadEvidence.count({ where: { tenantId: "tenant-a" } }),
        prisma.lead.count({ where: { tenantId: "tenant-a" } }),
      ])).toEqual([3, 1, 1, 3, 1])
    })

    it("merges manual customer contacts by normalized email", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-email-one",
        contact: { email: "JAN@NORDWIND.EXAMPLE", title: "Buyer" },
      }))
      const second = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-email-two",
        contact: { fullName: "Jan B. Becker", email: "jan@nordwind.example", phone: "+49 30 555 100" },
      }))

      expect(second.duplicate).toBe(true)
      expect(second.lead.contact.id).toBe(first.lead.contact.id)
      expect(second.lead.contact.companyId).toBe(first.lead.company.id)
      expect(second.lead.contact).toMatchObject({
        fullName: "Jan B. Becker",
        email: "jan@nordwind.example",
        title: "Buyer",
        phone: "+49 30 555 100",
        sourceIds: ["source-email-one", "source-email-two"],
      })
      expect(await prisma.contact.count({ where: { tenantId: "tenant-a" } })).toBe(1)
    })

    it("rolls back a tenant-scoped cross-company manual customer email collision", async () => {
      const factory = createPrismaSearchLeadsRepositoryFactory(prisma)
      const tenantA = factory.forTenant("tenant-a")
      const first = await tenantA.saveManualCustomer(manualCustomerInput({ sourceId: "source-collision-original" }))

      await expect(tenantA.saveManualCustomer(manualCustomerInput({
        sourceId: "source-collision-rejected",
        company: { name: "Southwind Automotive GmbH", website: "https://southwind.example" },
      }))).rejects.toThrow("Contact email is already assigned to another company")

      expect(await tenantA.getSource("source-collision-rejected")).toBeNull()
      expect(await Promise.all([
        prisma.searchSource.count({ where: { tenantId: "tenant-a" } }),
        prisma.company.count({ where: { tenantId: "tenant-a" } }),
        prisma.contact.count({ where: { tenantId: "tenant-a" } }),
        prisma.leadEvidence.count({ where: { tenantId: "tenant-a" } }),
        prisma.lead.count({ where: { tenantId: "tenant-a" } }),
      ])).toEqual([1, 1, 1, 1, 1])
      expect(await prisma.contact.findFirstOrThrow({ where: { tenantId: "tenant-a" } })).toMatchObject({
        id: first.lead.contact.id,
        companyId: first.lead.company.id,
        fullName: "Jan Becker",
        sourceIds: ["source-collision-original"],
      })

      const tenantB = factory.forTenant("tenant-b")
      const independent = await tenantB.saveManualCustomer(manualCustomerInput({
        sourceId: "source-collision-tenant-b",
        actor: { tenantId: "tenant-b", userId: "sales-b", role: "sales" },
        company: { name: "Southwind Automotive GmbH", website: "https://southwind.example" },
      }))
      expect(independent.duplicate).toBe(false)
      expect(independent.lead.contact.email).toBe("jan@nordwind.example")
      expect(independent.lead.contact.companyId).toBe(independent.lead.company.id)
      expect(await prisma.contact.count({ where: { tenantId: "tenant-b" } })).toBe(1)
    })

    it("merges email-free manual customer contacts by company, normalized name, and phone", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-phone-one",
        contact: { email: undefined, fullName: "Jan  Becker", phone: "+49 (30) 555-100" },
      }))
      const second = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-phone-two",
        contact: { email: undefined, fullName: "JAN-BECKER", phone: "49 30 555100" },
      }))

      expect(second.duplicate).toBe(true)
      expect(second.lead.contact.id).toBe(first.lead.contact.id)
      expect(await prisma.contact.count({ where: { tenantId: "tenant-a" } })).toBe(1)
      expect(await prisma.lead.count({ where: { tenantId: "tenant-a" } })).toBe(1)
    })

    it("preserves manual customer lead state and creator while appending unique provenance", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-state-one" }))
      const preservedScores = { credibility: 91, maturity: 82, priority: 73, reasons: ["preserved"] }
      await prisma.lead.update({
        where: { id: first.lead.id },
        data: { stage: "qualified", verificationStatus: "verified", scores: preservedScores },
      })
      await prisma.contact.update({
        where: { id: first.lead.contact.id },
        data: { verificationStatus: "verified" },
      })

      const second = await repository.saveManualCustomer(manualCustomerInput({
        sourceId: "source-state-two",
        actor: { tenantId: "tenant-a", userId: "sales-other", role: "sales" },
      }))

      expect(second).toMatchObject({
        duplicate: true,
        lead: {
          id: first.lead.id,
          stage: "qualified",
          verificationStatus: "verified",
          scores: preservedScores,
          createdByUserId: "sales-a",
          sourceIds: ["source-state-one", "source-state-two"],
          evidenceIds: ["evidence-source-state-one", "evidence-source-state-two"],
          contact: { verificationStatus: "verified" },
        },
      })
      expect(new Set(second.lead.sourceIds).size).toBe(2)
      expect(new Set(second.lead.evidenceIds).size).toBe(2)
    })

    it("includes tenant and id predicates on every converged manual graph mutation", async () => {
      const predicates: Array<Record<string, unknown>> = []
      const guardedPrisma = prisma.$extends({
        query: {
          company: {
            async updateMany({ args, query }) {
              predicates.push(args.where ?? {})
              return query(args)
            },
          },
          contact: {
            async updateMany({ args, query }) {
              predicates.push(args.where ?? {})
              return query(args)
            },
          },
          lead: {
            async updateMany({ args, query }) {
              predicates.push(args.where ?? {})
              return query(args)
            },
          },
        },
      }) as unknown as PrismaClient
      const repository = createPrismaSearchLeadsRepositoryFactory(guardedPrisma).forTenant("tenant-a")
      const first = await repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-guard-one" }))
      await repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-guard-two" }))

      expect(predicates).toEqual([
        { tenantId: "tenant-a", id: first.lead.company.id },
        { tenantId: "tenant-a", id: first.lead.contact.id },
        { tenantId: "tenant-a", id: first.lead.id },
      ])
    })

    it("converges two concurrent equivalent manual customer saves", async () => {
      const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant("tenant-a")

      const results = await Promise.all([
        repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-race-one" })),
        repository.saveManualCustomer(manualCustomerInput({ sourceId: "source-race-two" })),
      ])

      expect(results.map((result) => result.duplicate).sort()).toEqual([false, true])
      expect(new Set(results.map((result) => result.lead.company.id)).size).toBe(1)
      expect(new Set(results.map((result) => result.lead.contact.id)).size).toBe(1)
      expect(new Set(results.map((result) => result.lead.id)).size).toBe(1)
      expect(await Promise.all([
        prisma.searchSource.count({ where: { tenantId: "tenant-a" } }),
        prisma.company.count({ where: { tenantId: "tenant-a" } }),
        prisma.contact.count({ where: { tenantId: "tenant-a" } }),
        prisma.leadEvidence.count({ where: { tenantId: "tenant-a" } }),
        prisma.lead.count({ where: { tenantId: "tenant-a" } }),
      ])).toEqual([2, 1, 1, 2, 1])
    })

    it("keeps equivalent manual customers independent across tenants", async () => {
      const factory = createPrismaSearchLeadsRepositoryFactory(prisma)
      const tenantA = factory.forTenant("tenant-a")
      const tenantB = factory.forTenant("tenant-b")
      const resultA = await tenantA.saveManualCustomer(manualCustomerInput({ sourceId: "source-shared" }))
      const resultB = await tenantB.saveManualCustomer(manualCustomerInput({
        sourceId: "source-shared",
        actor: { tenantId: "tenant-b", userId: "sales-b", role: "sales" },
      }))

      expect(resultA.duplicate).toBe(false)
      expect(resultB.duplicate).toBe(false)
      expect(resultB.lead.id).not.toBe(resultA.lead.id)
      expect(await tenantA.listLeads()).toHaveLength(1)
      expect(await tenantB.listLeads()).toHaveLength(1)
      expect(await tenantB.getLead(resultA.lead.id)).toBeNull()
      expect(await prisma.company.count()).toBe(2)
      expect(await prisma.contact.count()).toBe(2)
      expect(await prisma.lead.count()).toBe(2)
    })
  })
})

const NOW = "2026-08-04T14:30:00.000Z"

function manualCustomerInput(input: {
  sourceId: string
  actor?: SaveManualCustomerInput["actor"]
  company?: Partial<SaveManualCustomerInput["customer"]["company"]>
  contact?: Partial<SaveManualCustomerInput["customer"]["contact"]>
}): SaveManualCustomerInput {
  return {
    actor: input.actor ?? { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
    customer: {
      company: {
        name: "Nordwind Automotive GmbH",
        website: "https://nordwind.example",
        country: "Germany",
        ...input.company,
      },
      contact: {
        fullName: "Jan Becker",
        email: "jan@nordwind.example",
        ...input.contact,
      },
    },
    source: {
      id: input.sourceId,
      providerId: "manual",
      operation: "manual_customer_entry",
      mode: "manual",
      status: "completed",
      capturedAt: NOW,
      license: "User provided business contact; tenant is responsible for source permission.",
    },
    evidence: {
      id: `evidence-${input.sourceId}`,
      providerId: "manual",
      sourceId: input.sourceId,
      claim: "Manual customer fixture.",
      capturedAt: NOW,
      confidence: 0.58,
      license: "User provided business contact; tenant is responsible for source permission.",
    },
    createdAt: NOW,
  }
}

async function seedCompleteSearchAndLeadGraph(repository: SearchLeadsRepository): Promise<{
  company: CompanyRecord
  contact: ContactRecord
  lead: LeadRecord
  evidence: LeadEvidence
}> {
  const source = {
    id: "source-a",
    providerId: "fixture",
    operation: "search",
    mode: "manual" as const,
    status: "completed" as const,
    capturedAt: NOW,
    license: "fixture",
  }
  await repository.appendSource(source)
  const company = (await repository.upsertCompany(companyInput("tenant-a.example"))).company
  const contact = (await repository.upsertContact(contactInput(company.id))).contact
  const lead = (await repository.upsertLead({
    companyId: company.id,
    contactId: contact.id,
    createdByUserId: "sales-a",
    stage: "new",
    sourceIds: [source.id],
    evidenceIds: ["evidence-a"],
    scores: { credibility: 7, maturity: 6, priority: 8, reasons: ["fixture"] },
    verificationStatus: "verified",
  })).lead
  const evidence: LeadEvidence = {
    id: "evidence-a",
    leadId: lead.id,
    companyId: company.id,
    contactId: contact.id,
    providerId: "fixture",
    sourceId: source.id,
    claim: "Fixture evidence",
    capturedAt: NOW,
    confidence: 0.9,
    license: "fixture",
  }
  await repository.appendEvidence(evidence)
  await repository.saveJob({
    id: "job-a",
    query: { query: "fixture", limit: 1 },
    status: "completed",
    cacheState: "miss",
    resultCount: 1,
    sourceIds: [source.id],
    createdAt: NOW,
    completedAt: NOW,
  }, [searchResult(company, contact, lead, evidence)])
  await repository.saveIdempotencyKey("idempotency-a", "job-a")
  await repository.saveCacheKey("cache-a", "job-a")
  await repository.appendUsage({
    id: "usage-a",
    providerId: "fixture",
    operation: "search",
    credits: 1,
    totalCallCount: 1,
    cachedCallCount: 0,
    newCallCount: 1,
    status: "completed",
    searchJobId: "job-a",
    recordedAt: NOW,
  })
  await repository.appendVerification({
    id: "verification-a",
    leadId: lead.id,
    providerId: "fixture",
    channel: "email",
    status: "verified",
    capturedAt: NOW,
    sourceId: source.id,
  })
  await repository.appendStageHistory({
    id: "stage-a",
    leadId: lead.id,
    fromStage: "new",
    toStage: "qualified",
    reason: "fixture",
    changedAt: NOW,
  })
  return { company, contact, lead, evidence }
}

function companyInput(domain: string): Omit<CompanyRecord, "id" | "createdAt" | "updatedAt"> {
  return {
    name: `Company ${domain}`,
    normalizedName: `company ${domain}`,
    domain,
    website: `https://${domain}`,
    sourceIds: ["source-a"],
  }
}

function contactInput(companyId: string): Omit<ContactRecord, "id" | "createdAt" | "updatedAt"> {
  return {
    companyId,
    fullName: "Morgan Chen",
    email: "morgan@example.test",
    verificationStatus: "verified",
    sourceIds: ["source-a"],
  }
}

function searchResult(
  company: CompanyRecord,
  contact: ContactRecord,
  lead: LeadRecord,
  evidence: LeadEvidence,
): SearchLeadResult {
  return {
    id: "result-a",
    discoveryTier: "qualified",
    company,
    contact,
    lead,
    scores: lead.scores,
    evidence: [evidence],
    matchReasons: ["fixture"],
    intelligence: {
      fitSummary: "fixture",
      buyingLikelihood: "中",
      whyMatches: ["fixture"],
      evidenceSummary: ["fixture"],
      whoToContact: contact.fullName,
      outreachAngle: "fixture",
      drafts: { email: "fixture", linkedin: "fixture", whatsapp: "fixture" },
      dataSources: ["fixture"],
    },
    verification: { phone: "unknown", email: "verified", reverseEvidence: "unknown" },
  }
}

async function createDatabase(temporaryDirectories: string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aivoya-search-leads-repository-"))
  temporaryDirectories.push(directory)
  return join(directory, "test.db")
}

function applyMigrations(database: DatabaseSync, files: string[]): void {
  for (const file of files) database.exec(readFileSync(file, "utf8"))
}

function indexNames(database: DatabaseSync, table: string): string[] {
  return database.prepare(`PRAGMA index_list('${table}')`).all().map((row) => String(row.name))
}
