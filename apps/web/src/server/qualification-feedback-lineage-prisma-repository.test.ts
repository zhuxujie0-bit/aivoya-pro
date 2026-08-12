import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { afterEach, describe, expect, it } from "vitest"

import {
  createQualificationFeedbackLineageRepository,
  type NormalizedOutcomeEventInput,
  type QualificationFeedbackArtifactLinkInput,
} from "./qualification-feedback-lineage-prisma-repository"

const migration = fileURLToPath(new URL("../../prisma/migrations/20260810163000_qualification_feedback_lineage/migration.sql", import.meta.url))
const temporaryDirectories: string[] = []
const clients: PrismaClient[] = []

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.$disconnect()))
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe("qualification feedback lineage Prisma repository", () => {
  it("keeps artifact links tenant-scoped, immutable, and idempotent", async () => {
    const { repository } = await createRepository()
    const link = makeArtifactLink()

    expect(await repository.appendArtifactLink(link)).toMatchObject({ id: link.id, metadata: { source: "qualification" } })
    expect(await repository.appendArtifactLink({ ...link, id: "replayed-row-id" })).toMatchObject({ id: link.id })

    await expect(repository.appendArtifactLink({ ...link, id: "changed-metadata", metadata: { source: "campaign" } })).rejects.toThrow("Conflicting immutable artifact link")
    await expect(repository.appendArtifactLink({ ...link, id: "changed-fingerprint", artifactFingerprint: "b".repeat(64) })).rejects.toThrow("Conflicting immutable artifact link")

    expect(await repository.listByLead("tenant-b", link.leadId)).toEqual([])
    await repository.appendArtifactLink({ ...link, id: "tenant-b-link", tenantId: "tenant-b" })
    expect((await repository.listByLead("tenant-a", link.leadId)).map((item) => item.id)).toEqual([link.id])
    expect((await repository.listByLead("tenant-b", link.leadId)).map((item) => item.id)).toEqual(["tenant-b-link"])
  })

  it("requires a complete exact tenant-and-lead-scoped parent artifact identity", async () => {
    const { repository } = await createRepository()
    const root = makeArtifactLink()
    await repository.appendArtifactLink(root)

    const child = makeChildLink(root)
    expect(await repository.appendArtifactLink(child)).toMatchObject({ parent: artifactIdentity(root) })

    await expect(repository.appendArtifactLink({
      ...makeChildLink(root, "unresolved-child"),
      parent: { ...artifactIdentity(root), artifactFingerprint: "f".repeat(64) },
    })).rejects.toThrow("exact tenant-scoped parent artifact")
    await expect(repository.appendArtifactLink({
      ...makeChildLink(root, "other-lead-child"),
      leadId: "lead-b",
    })).rejects.toThrow("exact tenant-scoped parent artifact")
    await expect(repository.appendArtifactLink({
      ...makeChildLink(root, "incomplete-child"),
      parent: { ...artifactIdentity(root), artifactVersion: "" },
    })).rejects.toThrow("complete non-empty strings")
  })

  it("preserves raw outcome evidence and rejects conflicting provider-event replays", async () => {
    const { repository } = await createRepository()
    const event = makeOutcome("REPLIED")

    const appended = await repository.appendOutcome(event)
    expect(appended).toMatchObject({
      id: event.id,
      rawEventPayload: { provider: { disposition: "reply", score: 0.91 }, opaque: [3, 1, 2] },
      evidenceRefs: [{ sourceId: "message-1", excerpt: "Need a quote" }],
    })
    expect(await repository.appendOutcome({ ...event, id: "replayed-row-id" })).toMatchObject({ id: event.id })

    await expect(repository.appendOutcome({ ...event, id: "conflicting-type", outcomeType: "UNKNOWN" })).rejects.toThrow("Conflicting normalized outcome replay")
    await expect(repository.appendOutcome({ ...event, id: "conflicting-payload", rawEventPayload: { changed: true } })).rejects.toThrow("Conflicting normalized outcome replay")

    expect(await repository.listByLead("tenant-b", event.leadId)).toEqual([])
    await repository.appendOutcome({ ...event, id: "tenant-b-event", tenantId: "tenant-b" })
    expect((await repository.listByLead("tenant-a", event.leadId)).map((item) => item.id)).toEqual([event.id])
    expect((await repository.listByLead("tenant-b", event.leadId)).map((item) => item.id)).toEqual(["tenant-b-event"])
  })

  it("supports every normalized outcome type, confidence bounds, and deterministic chronology", async () => {
    const { repository } = await createRepository()
    const outcomeTypes = ["DELIVERED", "OPENED", "CLICKED", "REPLIED", "MEETING", "QUOTE", "WIN", "REJECTION", "BOUNCE", "UNSUBSCRIBE", "COMPLAINT", "NO_RESPONSE", "UNKNOWN"] as const
    for (const [index, outcomeType] of outcomeTypes.entries()) {
      await repository.appendOutcome({ ...makeOutcome(outcomeType), id: `outcome-${index}`, providerEventId: `provider-${index}`, observedAt: new Date(`2026-08-10T08:${String(10 + index).padStart(2, "0")}:00.000Z`) })
    }
    await repository.appendArtifactLink({ ...makeArtifactLink(), createdAt: new Date("2026-08-10T08:10:00.000Z") })
    const lineage = await repository.listByLead("tenant-a", "lead-a")
    expect(lineage.slice(0, 2).map((item) => `${item.kind}:${item.id}`)).toEqual(["ARTIFACT_LINK:lineage-root", "OUTCOME:outcome-0"])
    expect(lineage.filter((item) => item.kind === "OUTCOME").map((item) => item.outcomeType)).toEqual([...outcomeTypes])
    await expect(repository.appendOutcome({ ...makeOutcome("UNKNOWN"), confidence: 1.1 })).rejects.toThrow("between 0 and 1")
    await expect(repository.appendOutcome({ ...makeOutcome("UNKNOWN"), confidence: -0.1 })).rejects.toThrow("between 0 and 1")
    await expect(repository.appendOutcome({ ...makeOutcome("UNKNOWN"), rawEventPayload: new Date("2026-08-10T00:00:00Z") })).rejects.toThrow("valid JSON")
  })
})

async function createRepository() {
  const directory = await mkdtemp(join(tmpdir(), "aivoya-qualification-feedback-"))
  temporaryDirectories.push(directory)
  const databasePath = join(directory, "test.db")
  const database = new DatabaseSync(databasePath)
  database.exec(readFileSync(migration, "utf8"))
  database.close()
  const client = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${databasePath}` }) })
  clients.push(client)
  return { repository: createQualificationFeedbackLineageRepository(client), client }
}

function makeArtifactLink(): QualificationFeedbackArtifactLinkInput {
  return {
    id: "lineage-root",
    tenantId: "tenant-a",
    leadId: "lead-a",
    artifactType: "QUALIFICATION_SNAPSHOT",
    artifactId: "qualification-a",
    artifactVersion: "qualification/1.0.0",
    artifactFingerprint: "a".repeat(64),
    metadata: { source: "qualification" },
    createdAt: new Date("2026-08-10T08:00:00.000Z"),
  }
}

function makeChildLink(parent: QualificationFeedbackArtifactLinkInput, id = "lineage-child"): QualificationFeedbackArtifactLinkInput {
  return {
    ...makeArtifactLink(),
    id,
    artifactType: "SEARCH_STRATEGY",
    artifactId: `strategy-${id}`,
    artifactVersion: "strategy/1.0.0",
    artifactFingerprint: "c".repeat(64),
    parent: artifactIdentity(parent),
    metadata: { source: "strategy" },
    createdAt: new Date("2026-08-10T08:01:00.000Z"),
  }
}

function artifactIdentity(link: QualificationFeedbackArtifactLinkInput) {
  return {
    artifactType: link.artifactType,
    artifactId: link.artifactId,
    artifactVersion: link.artifactVersion,
    artifactFingerprint: link.artifactFingerprint,
  }
}

function makeOutcome(outcomeType: NormalizedOutcomeEventInput["outcomeType"]): NormalizedOutcomeEventInput {
  return {
    id: `outcome-${outcomeType.toLowerCase()}`,
    tenantId: "tenant-a",
    leadId: "lead-a",
    contactId: "contact-a",
    campaignId: "campaign-a",
    channel: "email",
    outcomeType,
    providerEventId: `provider-${outcomeType.toLowerCase()}`,
    confidence: 0.91,
    observedAt: new Date("2026-08-10T08:02:00.000Z"),
    rawEventPayload: { provider: { disposition: "reply", score: 0.91 }, opaque: [3, 1, 2] },
    evidenceRefs: [{ sourceId: "message-1", excerpt: "Need a quote" }],
    createdAt: new Date("2026-08-10T08:03:00.000Z"),
  }
}
