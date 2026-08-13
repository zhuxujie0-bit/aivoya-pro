import { readFile } from "node:fs/promises"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createClient, type Client } from "@libsql/client"
import { afterEach, describe, expect, it } from "vitest"

const baselineMigration = "prisma/migrations/20260723063040_init_task4/migration.sql"
const inboundMigration = "prisma/migrations/20260729090000_inbound_email_unibox/migration.sql"
const whatsappMigration = "prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql"
const crmMigration = "prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql"
const newTableContracts = {
  EmailIngest: {
    columns: ["id", "tenantId", "channelAccountId", "mailboxName", "uidValidity", "mailboxUid", "senderAddress", "senderName", "subject", "receivedAt", "retentionExpiresAt", "sourceState", "createdAt", "updatedAt"],
    nullable: ["receivedAt"],
    defaults: { tenantId: "'default'", mailboxName: "'INBOX'", senderAddress: "''", senderName: "''", subject: "''", sourceState: "'available'", createdAt: "CURRENT_TIMESTAMP" },
  },
  EmailClassificationDecision: {
    columns: ["id", "tenantId", "emailIngestId", "category", "confidence", "route", "reasonCodes", "evidenceReferences", "ruleVersion", "classifierVersion", "modelVersion", "language", "createdAt"],
    nullable: [],
    defaults: { tenantId: "'default'", route: "'uncertain'", ruleVersion: "''", classifierVersion: "''", modelVersion: "''", language: "''", createdAt: "CURRENT_TIMESTAMP" },
  },
  EmailClassificationOverride: {
    columns: ["id", "tenantId", "emailIngestId", "decisionId", "category", "reason", "actorMemberId", "createdAt"],
    nullable: ["decisionId", "actorMemberId"],
    defaults: { tenantId: "'default'", reason: "''", createdAt: "CURRENT_TIMESTAMP" },
  },
  CompanyDomain: {
    columns: ["id", "tenantId", "companyId", "domain", "normalizedDomain", "verificationStatus", "verificationSource", "verifiedAt", "createdAt", "updatedAt"],
    nullable: ["verificationSource", "verifiedAt"],
    defaults: { tenantId: "'default'", verificationStatus: "'unknown'", createdAt: "CURRENT_TIMESTAMP" },
  },
  LeadSemanticAnalysis: {
    columns: ["id", "tenantId", "leadId", "trigger", "signals", "evidenceReferences", "warnings", "modelVersion", "promptVersion", "createdAt"],
    nullable: [],
    defaults: { tenantId: "'default'", trigger: "'inbound_email'", modelVersion: "''", promptVersion: "''", createdAt: "CURRENT_TIMESTAMP" },
  },
  LeadScoreSnapshot: {
    columns: ["id", "tenantId", "leadId", "credibilityScore", "maturityScore", "priorityScore", "conversionProbability", "conversionState", "ruleVersion", "modelVersion", "promptVersion", "trigger", "evidenceReferences", "reasons", "warnings", "createdAt"],
    nullable: ["credibilityScore", "maturityScore", "priorityScore", "conversionProbability"],
    defaults: { tenantId: "'default'", conversionState: "'uncalibrated'", ruleVersion: "''", modelVersion: "''", promptVersion: "''", trigger: "'inbound_email'", createdAt: "CURRENT_TIMESTAMP" },
  },
  LeadScoreJob: {
    columns: ["id", "tenantId", "leadId", "dedupeKey", "trigger", "status", "scheduledAt", "lockedAt", "completedAt", "lastError", "createdAt", "updatedAt"],
    nullable: ["lockedAt", "completedAt", "lastError"],
    defaults: { tenantId: "'default'", trigger: "'inbound_email'", status: "'pending'", scheduledAt: "CURRENT_TIMESTAMP", createdAt: "CURRENT_TIMESTAMP" },
  },
  WorkspaceMember: {
    columns: ["id", "tenantId", "email", "displayName", "role", "status", "createdAt", "updatedAt"],
    nullable: [],
    defaults: { tenantId: "'default'", displayName: "''", role: "'member'", status: "'active'", createdAt: "CURRENT_TIMESTAMP" },
  },
  AssignmentHistory: {
    columns: ["id", "tenantId", "leadId", "assigneeMemberId", "previousOwnerMemberId", "reason", "createdAt"],
    nullable: ["previousOwnerMemberId"],
    defaults: { tenantId: "'default'", reason: "''", createdAt: "CURRENT_TIMESTAMP" },
  },
  QuoteTask: {
    columns: ["id", "tenantId", "leadId", "ownerMemberId", "sourceConversationId", "status", "dueAt", "requestedProducts", "notes", "createdAt", "updatedAt"],
    nullable: ["ownerMemberId", "sourceConversationId", "dueAt"],
    defaults: { tenantId: "'default'", status: "'open'", notes: "''", createdAt: "CURRENT_TIMESTAMP" },
  },
} as const

const indexContracts = [
  ["EmailIngest", "EmailIngest_tenantId_channelAccountId_uidValidity_mailboxUid_key", 1, ["tenantId", "channelAccountId", "uidValidity", "mailboxUid"]],
  ["EmailIngest", "EmailIngest_tenantId_retentionExpiresAt_idx", 0, ["tenantId", "retentionExpiresAt"]],
  ["EmailIngest", "EmailIngest_tenantId_channelAccountId_mailboxName_idx", 0, ["tenantId", "channelAccountId", "mailboxName"]],
  ["EmailIngest", "EmailIngest_tenantId_id_key", 1, ["tenantId", "id"]],
  ["EmailClassificationDecision", "EmailClassificationDecision_emailIngestId_idx", 0, ["emailIngestId"]],
  ["EmailClassificationDecision", "EmailClassificationDecision_tenantId_category_createdAt_idx", 0, ["tenantId", "category", "createdAt"]],
  ["EmailClassificationDecision", "EmailClassificationDecision_tenantId_id_key", 1, ["tenantId", "id"]],
  ["EmailClassificationOverride", "EmailClassificationOverride_tenantId_emailIngestId_createdAt_idx", 0, ["tenantId", "emailIngestId", "createdAt"]],
  ["CompanyDomain", "CompanyDomain_tenantId_normalizedDomain_key", 1, ["tenantId", "normalizedDomain"]],
  ["CompanyDomain", "CompanyDomain_tenantId_companyId_idx", 0, ["tenantId", "companyId"]],
  ["LeadSemanticAnalysis", "LeadSemanticAnalysis_tenantId_leadId_createdAt_idx", 0, ["tenantId", "leadId", "createdAt"]],
  ["LeadScoreSnapshot", "LeadScoreSnapshot_tenantId_leadId_createdAt_idx", 0, ["tenantId", "leadId", "createdAt"]],
  ["LeadScoreSnapshot", "LeadScoreSnapshot_tenantId_id_key", 1, ["tenantId", "id"]],
  ["LeadScoreSnapshot", "LeadScoreSnapshot_tenantId_leadId_id_key", 1, ["tenantId", "leadId", "id"]],
  ["LeadScoreJob", "LeadScoreJob_tenantId_dedupeKey_key", 1, ["tenantId", "dedupeKey"]],
  ["LeadScoreJob", "LeadScoreJob_tenantId_status_scheduledAt_idx", 0, ["tenantId", "status", "scheduledAt"]],
  ["LeadScoreJob", "LeadScoreJob_tenantId_leadId_idx", 0, ["tenantId", "leadId"]],
  ["WorkspaceMember", "WorkspaceMember_tenantId_email_key", 1, ["tenantId", "email"]],
  ["WorkspaceMember", "WorkspaceMember_tenantId_status_idx", 0, ["tenantId", "status"]],
  ["WorkspaceMember", "WorkspaceMember_tenantId_id_key", 1, ["tenantId", "id"]],
  ["AssignmentHistory", "AssignmentHistory_tenantId_leadId_createdAt_idx", 0, ["tenantId", "leadId", "createdAt"]],
  ["AssignmentHistory", "AssignmentHistory_tenantId_assigneeMemberId_createdAt_idx", 0, ["tenantId", "assigneeMemberId", "createdAt"]],
  ["QuoteTask", "QuoteTask_tenantId_leadId_status_idx", 0, ["tenantId", "leadId", "status"]],
  ["QuoteTask", "QuoteTask_tenantId_ownerMemberId_status_idx", 0, ["tenantId", "ownerMemberId", "status"]],
  ["ChannelAccount", "ChannelAccount_tenantId_id_key", 1, ["tenantId", "id"]],
  ["Lead", "Lead_tenantId_id_key", 1, ["tenantId", "id"]],
  ["Lead", "Lead_tenantId_ownerMemberId_idx", 0, ["tenantId", "ownerMemberId"]],
  ["Conversation", "Conversation_tenantId_salesCategory_lastMessageAt_idx", 0, ["tenantId", "salesCategory", "lastMessageAt"]],
] as const

const relationContracts = [
  ["EmailIngest", "tenantId", "ChannelAccount", "tenantId", "RESTRICT"],
  ["EmailIngest", "channelAccountId", "ChannelAccount", "id", "RESTRICT"],
  ["EmailClassificationDecision", "tenantId", "EmailIngest", "tenantId", "CASCADE"],
  ["EmailClassificationDecision", "emailIngestId", "EmailIngest", "id", "CASCADE"],
  ["EmailClassificationOverride", "emailIngestId", "EmailIngest", "id", "CASCADE"],
  ["EmailClassificationOverride", "decisionId", "EmailClassificationDecision", "id", "SET NULL"],
  ["CompanyDomain", "companyId", "Company", "id", "CASCADE"],
  ["LeadSemanticAnalysis", "leadId", "Lead", "id", "CASCADE"],
  ["LeadScoreSnapshot", "tenantId", "Lead", "tenantId", "CASCADE"],
  ["LeadScoreSnapshot", "leadId", "Lead", "id", "CASCADE"],
  ["LeadScoreJob", "leadId", "Lead", "id", "CASCADE"],
  ["AssignmentHistory", "leadId", "Lead", "id", "CASCADE"],
  ["AssignmentHistory", "assigneeMemberId", "WorkspaceMember", "id", "RESTRICT"],
  ["QuoteTask", "leadId", "Lead", "id", "CASCADE"],
  ["QuoteTask", "ownerMemberId", "WorkspaceMember", "id", "SET NULL"],
  ["Conversation", "tenantId", "EmailClassificationDecision", "tenantId", "RESTRICT"],
  ["Conversation", "classificationDecisionId", "EmailClassificationDecision", "id", "RESTRICT"],
  ["Conversation", "tenantId", "EmailIngest", "tenantId", "RESTRICT"],
  ["Conversation", "emailIngestId", "EmailIngest", "id", "RESTRICT"],
  ["Lead", "tenantId", "WorkspaceMember", "tenantId", "RESTRICT"],
  ["Lead", "ownerMemberId", "WorkspaceMember", "id", "RESTRICT"],
  ["Lead", "tenantId", "LeadScoreSnapshot", "tenantId", "RESTRICT"],
  ["Lead", "id", "LeadScoreSnapshot", "leadId", "RESTRICT"],
  ["Lead", "currentScoreSnapshotId", "LeadScoreSnapshot", "id", "RESTRICT"],
] as const

describe("Unibox CRM scoring and filtering migration", () => {
  let directory = ""
  let client: Client | undefined

  afterEach(async () => {
    client?.close()
    if (directory) await rm(directory, { recursive: true, force: true })
    directory = ""
    client = undefined
  })

  it("upgrades a legacy database with durable CRM filtering, ownership, and scoring records", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-unibox-crm-schema-"))
    client = createClient({ url: `file:${path.join(directory, "legacy.db")}` })
    await client.executeMultiple(await readFile(baselineMigration, "utf8"))
    await client.executeMultiple(await readFile(inboundMigration, "utf8"))
    await client.executeMultiple(await readFile(whatsappMigration, "utf8"))
    await client.execute({
      sql: `INSERT INTO "Company" ("id", "dedupKey", "name", "normalizedName", "sourceIds", "updatedAt")
            VALUES ('company-legacy', 'legacy', 'Legacy Co', 'legacy co', '[]', CURRENT_TIMESTAMP)`,
      args: [],
    })
    await client.execute({
      sql: `INSERT INTO "Contact" ("id", "dedupKey", "companyId", "fullName", "sourceIds", "updatedAt")
            VALUES ('contact-legacy', 'legacy@example.com', 'company-legacy', 'Legacy Contact', '[]', CURRENT_TIMESTAMP)`,
      args: [],
    })
    await client.execute({
      sql: `INSERT INTO "Lead" ("id", "dedupKey", "companyId", "contactId", "sourceIds", "evidenceIds", "scores", "updatedAt")
            VALUES ('lead-legacy', 'legacy-lead', 'company-legacy', 'contact-legacy', '[]', '[]', '{}', CURRENT_TIMESTAMP)`,
      args: [],
    })
    await client.execute({
      sql: `INSERT INTO "Conversation" ("id", "channel", "externalThreadId", "updatedAt")
            VALUES ('conversation-legacy', 'email', 'legacy-thread', CURRENT_TIMESTAMP)`,
      args: [],
    })

    await client.executeMultiple(await readFile(crmMigration, "utf8"))

    expect(await tableNames(client)).toEqual(expect.arrayContaining([
      "EmailIngest",
      "EmailClassificationDecision",
      "EmailClassificationOverride",
      "CompanyDomain",
      "LeadSemanticAnalysis",
      "LeadScoreSnapshot",
      "LeadScoreJob",
      "WorkspaceMember",
      "AssignmentHistory",
      "QuoteTask",
    ]))
    for (const [table, contract] of Object.entries(newTableContracts)) {
      expect(await tableInfo(client, table)).toEqual(expectedTableInfo(contract))
    }

    for (const [table, name, unique, columns] of indexContracts) {
      const list = await indexList(client, table)
      expect(list.find((index) => index.name === name)).toEqual({
        seq: expect.any(Number),
        name,
        unique,
        origin: "c",
        partial: 0,
      })
      expect(await indexInfo(client, name)).toEqual(columns.map((column, seqno) => ({
        seqno,
        cid: expect.any(Number),
        name: column,
      })))
    }

    for (const [table, from, targetTable, targetColumn, onDelete] of relationContracts) {
      expect(await foreignKeyInfo(client, table)).toEqual(expect.arrayContaining([{
        id: expect.any(Number),
        seq: targetColumn === "tenantId" ? 0 : targetColumn === "leadId" ? 1 : table === "Lead" && targetTable === "LeadScoreSnapshot" ? 2 : relationContracts.some(([otherTable, otherFrom, otherTarget]) => otherTable === table && otherFrom === "tenantId" && otherTarget === targetTable) ? 1 : 0,
        table: targetTable,
        from,
        to: targetColumn,
        on_update: "CASCADE",
        on_delete: onDelete,
        match: "NONE",
      }]))
    }
    for (const table of new Set(relationContracts.map(([table]) => table))) {
      expect((await foreignKeyInfo(client, table)).length).toBe(relationContracts.filter(([candidate]) => candidate === table).length)
    }

    expectColumns(await tableInfo(client, "Conversation"), [
      ["salesCategory", "TEXT", 0, null],
      ["salesCategoryConfidence", "REAL", 0, null],
      ["classificationDecisionId", "TEXT", 0, null],
      ["emailIngestId", "TEXT", 0, null],
      ["leadLinkStatus", "TEXT", 1, "'unlinked'"],
    ])
    expectColumns(await tableInfo(client, "Lead"), [
      ["ownerMemberId", "TEXT", 0, null],
      ["currentScoreSnapshotId", "TEXT", 0, null],
      ["currentCredibilityScore", "REAL", 0, null],
      ["currentMaturityScore", "REAL", 0, null],
      ["currentPriorityScore", "REAL", 0, null],
      ["conversionProbability", "REAL", 0, null],
      ["conversionState", "TEXT", 1, "'uncalibrated'"],
      ["scoreUpdatedAt", "DATETIME", 0, null],
    ])
    expectColumns(await tableInfo(client, "Contact"), [
      ["verificationSource", "TEXT", 0, null],
      ["verificationCheckedAt", "DATETIME", 0, null],
      ["emailVerifiedAt", "DATETIME", 0, null],
    ])
    expectColumns(await tableInfo(client, "Company"), [
      ["verificationStatus", "TEXT", 1, "'unknown'"],
      ["verificationSource", "TEXT", 0, null],
      ["verificationCheckedAt", "DATETIME", 0, null],
    ])

    const legacy = await client.execute({
      sql: `SELECT c."salesCategory", c."salesCategoryConfidence", c."classificationDecisionId", c."emailIngestId", c."leadLinkStatus",
                   l."ownerMemberId", l."currentScoreSnapshotId", l."currentCredibilityScore", l."currentMaturityScore", l."currentPriorityScore", l."conversionProbability", l."conversionState", l."scoreUpdatedAt",
                   ct."verificationSource", ct."verificationCheckedAt", ct."emailVerifiedAt",
                   co."verificationStatus", co."verificationSource", co."verificationCheckedAt"
            FROM "Conversation" c
            CROSS JOIN "Lead" l
            CROSS JOIN "Contact" ct
            CROSS JOIN "Company" co
            WHERE c."id" = 'conversation-legacy' AND l."id" = 'lead-legacy' AND ct."id" = 'contact-legacy' AND co."id" = 'company-legacy'`,
      args: [],
    })
    expect(legacy.rows).toEqual([{
      salesCategory: null,
      salesCategoryConfidence: null,
      classificationDecisionId: null,
      emailIngestId: null,
      leadLinkStatus: "unlinked",
      ownerMemberId: null,
      currentScoreSnapshotId: null,
      currentCredibilityScore: null,
      currentMaturityScore: null,
      currentPriorityScore: null,
      conversionProbability: null,
      conversionState: "uncalibrated",
      scoreUpdatedAt: null,
      verificationSource: null,
      verificationCheckedAt: null,
      emailVerifiedAt: null,
      verificationStatus: "unknown",
    }])

  })

  it("rejects dangling, cross-workspace, and wrong-owner links", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-unibox-crm-relations-"))
    client = createClient({ url: `file:${path.join(directory, "relations.db")}` })
    await client.executeMultiple(await readFile(baselineMigration, "utf8"))
    await client.executeMultiple(await readFile(inboundMigration, "utf8"))
    await client.executeMultiple(await readFile(whatsappMigration, "utf8"))
    await client.executeMultiple(await readFile(crmMigration, "utf8"))
    await client.execute("PRAGMA foreign_keys = ON")

    await client.execute(`INSERT INTO "ChannelAccount" ("id", "tenantId", "provider", "email", "updatedAt") VALUES ('account-default', 'default', 'custom-smtp', 'default@example.com', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "ChannelAccount" ("id", "tenantId", "provider", "email", "updatedAt") VALUES ('account-other', 'other', 'custom-smtp', 'other@example.com', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "EmailIngest" ("id", "tenantId", "channelAccountId", "uidValidity", "mailboxUid", "retentionExpiresAt", "updatedAt") VALUES ('ingest-default', 'default', 'account-default', '1', '1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "EmailClassificationDecision" ("id", "tenantId", "emailIngestId", "category", "confidence", "reasonCodes", "evidenceReferences") VALUES ('decision-default', 'default', 'ingest-default', 'customer_buyer', 1, '[]', '[]')`)
    await client.execute(`INSERT INTO "Company" ("id", "tenantId", "dedupKey", "name", "normalizedName", "sourceIds", "updatedAt") VALUES ('company-other', 'other', 'other', 'Other', 'other', '[]', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "Lead" ("id", "tenantId", "dedupKey", "companyId", "sourceIds", "evidenceIds", "scores", "updatedAt") VALUES ('lead-default', 'default', 'lead-default', 'company-other', '[]', '[]', '{}', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "Lead" ("id", "tenantId", "dedupKey", "companyId", "sourceIds", "evidenceIds", "scores", "updatedAt") VALUES ('lead-default-two', 'default', 'lead-default-two', 'company-other', '[]', '[]', '{}', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "Lead" ("id", "tenantId", "dedupKey", "companyId", "sourceIds", "evidenceIds", "scores", "updatedAt") VALUES ('lead-other', 'other', 'lead-other', 'company-other', '[]', '[]', '{}', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "WorkspaceMember" ("id", "tenantId", "email", "updatedAt") VALUES ('member-default', 'default', 'member@example.com', CURRENT_TIMESTAMP)`)
    await client.execute(`INSERT INTO "LeadScoreSnapshot" ("id", "tenantId", "leadId", "evidenceReferences", "reasons", "warnings") VALUES ('snapshot-default', 'default', 'lead-default', '[]', '[]', '[]')`)
    await client.execute(`INSERT INTO "Conversation" ("id", "tenantId", "channel", "externalThreadId", "updatedAt") VALUES ('conversation-other', 'other', 'email', 'other-thread', CURRENT_TIMESTAMP)`)

    const invalidStatements = [
      `INSERT INTO "EmailIngest" ("id", "tenantId", "channelAccountId", "uidValidity", "mailboxUid", "retentionExpiresAt", "updatedAt") VALUES ('dangling-ingest', 'default', 'missing', '1', '2', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      `INSERT INTO "EmailIngest" ("id", "tenantId", "channelAccountId", "uidValidity", "mailboxUid", "retentionExpiresAt", "updatedAt") VALUES ('cross-ingest', 'default', 'account-other', '1', '3', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      `UPDATE "Conversation" SET "classificationDecisionId" = 'missing' WHERE "id" = 'conversation-other'`,
      `UPDATE "Conversation" SET "classificationDecisionId" = 'decision-default' WHERE "id" = 'conversation-other'`,
      `UPDATE "Conversation" SET "emailIngestId" = 'missing' WHERE "id" = 'conversation-other'`,
      `UPDATE "Conversation" SET "emailIngestId" = 'ingest-default' WHERE "id" = 'conversation-other'`,
      `UPDATE "Lead" SET "ownerMemberId" = 'missing' WHERE "id" = 'lead-other'`,
      `UPDATE "Lead" SET "ownerMemberId" = 'member-default' WHERE "id" = 'lead-other'`,
      `UPDATE "Lead" SET "currentScoreSnapshotId" = 'missing' WHERE "id" = 'lead-other'`,
      `UPDATE "Lead" SET "currentScoreSnapshotId" = 'snapshot-default' WHERE "id" = 'lead-other'`,
    ]
    for (const statement of invalidStatements) {
      await expect(client.execute(statement)).rejects.toThrow(/FOREIGN KEY constraint failed/)
    }

    const ownershipResults = await Promise.allSettled([
      client.execute(`INSERT INTO "LeadScoreSnapshot" ("id", "tenantId", "leadId", "evidenceReferences", "reasons", "warnings") VALUES ('snapshot-cross-tenant', 'other', 'lead-default', '[]', '[]', '[]')`),
      client.execute(`UPDATE "Lead" SET "currentScoreSnapshotId" = 'snapshot-default' WHERE "id" = 'lead-default-two'`),
    ])
    expect(ownershipResults.map((result) => result.status)).toEqual(["rejected", "rejected"])
    for (const result of ownershipResults) {
      expect(result).toMatchObject({ reason: expect.objectContaining({ message: expect.stringMatching(/FOREIGN KEY constraint failed/) }) })
    }
  })
})

async function tableNames(client: Client) {
  const result = await client.execute({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    args: [],
  })
  return result.rows.map((row) => String(row.name))
}

async function tableInfo(client: Client, table: string) {
  const result = await client.execute({ sql: `PRAGMA table_info("${table}")`, args: [] })
  return result.rows.map((row) => ({
    cid: Number(row.cid),
    name: String(row.name),
    type: String(row.type),
    notnull: Number(row.notnull),
    dflt_value: row.dflt_value === null ? null : String(row.dflt_value),
    pk: Number(row.pk),
  }))
}

async function indexList(client: Client, table: string) {
  const result = await client.execute({ sql: `PRAGMA index_list("${table}")`, args: [] })
  return result.rows.map((row) => ({
    seq: Number(row.seq),
    name: String(row.name),
    unique: Number(row.unique),
    origin: String(row.origin),
    partial: Number(row.partial),
  }))
}

async function indexInfo(client: Client, index: string) {
  const result = await client.execute({ sql: `PRAGMA index_info("${index}")`, args: [] })
  return result.rows.map((row) => ({ seqno: Number(row.seqno), cid: Number(row.cid), name: String(row.name) }))
}

async function foreignKeyInfo(client: Client, table: string) {
  const result = await client.execute({ sql: `PRAGMA foreign_key_list("${table}")`, args: [] })
  return result.rows.map((row) => ({
    id: Number(row.id),
    seq: Number(row.seq),
    table: String(row.table),
    from: String(row.from),
    to: String(row.to),
    on_update: String(row.on_update),
    on_delete: String(row.on_delete),
    match: String(row.match),
  }))
}

function expectedTableInfo(contract: { columns: readonly string[], nullable: readonly string[], defaults: object }) {
  const defaults = contract.defaults as Record<string, string>
  return contract.columns.map((name, cid) => ({
    cid,
    name,
    type: columnType(name),
    notnull: contract.nullable.includes(name) ? 0 : 1,
    dflt_value: defaults[name] ?? null,
    pk: name === "id" ? 1 : 0,
  }))
}

function columnType(name: string) {
  if (["confidence", "credibilityScore", "maturityScore", "priorityScore", "conversionProbability"].includes(name)) return "REAL"
  if (["reasonCodes", "evidenceReferences", "signals", "warnings", "reasons", "requestedProducts"].includes(name)) return "JSONB"
  if (name.endsWith("At") || name === "retentionExpiresAt") return "DATETIME"
  return "TEXT"
}

function expectColumns(actual: Awaited<ReturnType<typeof tableInfo>>, expected: ReadonlyArray<readonly [string, string, number, string | null]>) {
  for (const [name, type, notnull, dflt_value] of expected) {
    expect(actual.find((column) => column.name === name)).toEqual({
      cid: expect.any(Number),
      name,
      type,
      notnull,
      dflt_value,
      pk: 0,
    })
  }
}
