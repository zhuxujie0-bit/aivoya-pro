import { Prisma, type PrismaClient } from "@prisma/client"

import {
  NORMALIZED_OUTCOME_TYPES,
  type NormalizedOutcomeEvent,
  type NormalizedOutcomeEventInput,
  type QualificationFeedbackArtifactLink,
  type QualificationFeedbackArtifactIdentity,
  type QualificationFeedbackArtifactLinkInput,
  type QualificationFeedbackLineageRepository,
} from "./qualification-feedback-lineage"

export type { NormalizedOutcomeEventInput, QualificationFeedbackArtifactLinkInput } from "./qualification-feedback-lineage"

export function createQualificationFeedbackLineageRepository(client: PrismaClient): QualificationFeedbackLineageRepository {
  return {
    async appendArtifactLink(input) {
      validateArtifactLink(input)
      if (input.parent) await requireExactParent(client, input)

      const existing = await findArtifactVersion(client, input)
      if (existing) {
        assertSameArtifactLink(existing, input)
        return toArtifactLink(existing)
      }

      try {
        return toArtifactLink(await client.qualificationFeedbackLineage.create({ data: artifactLinkData(input) }))
      } catch (error) {
        if (!isUniqueConflict(error)) throw error
        const collided = await findArtifactVersion(client, input)
        if (!collided) throw error
        assertSameArtifactLink(collided, input)
        return toArtifactLink(collided)
      }
    },
    async appendOutcome(input) {
      validateOutcome(input)
      const existing = await findOutcome(client, input.tenantId, input.providerEventId)
      if (existing) {
        assertSameOutcome(existing, input)
        return toOutcome(existing)
      }

      try {
        return toOutcome(await client.normalizedOutcomeEvent.create({ data: outcomeData(input) }))
      } catch (error) {
        if (!isUniqueConflict(error)) throw error
        const collided = await findOutcome(client, input.tenantId, input.providerEventId)
        if (!collided) throw error
        assertSameOutcome(collided, input)
        return toOutcome(collided)
      }
    },
    async listByLead(tenantId, leadId) {
      const [links, outcomes] = await Promise.all([
        client.qualificationFeedbackLineage.findMany({ where: { tenantId, leadId } }),
        client.normalizedOutcomeEvent.findMany({ where: { tenantId, leadId } }),
      ])
      return [
        ...links.map((row) => ({ ...toArtifactLink(row), kind: "ARTIFACT_LINK" as const, occurredAt: row.createdAt })),
        ...outcomes.map((row) => ({ ...toOutcome(row), kind: "OUTCOME" as const, occurredAt: row.observedAt })),
      ].sort(compareLineageItems)
    },
  }
}

function validateOutcome(input: NormalizedOutcomeEventInput): void {
  validateRequiredStrings(input, ["id", "tenantId", "leadId", "channel", "providerEventId"])
  validateOptionalString(input.contactId, "Outcome contactId")
  validateOptionalString(input.campaignId, "Outcome campaignId")
  if (!NORMALIZED_OUTCOME_TYPES.includes(input.outcomeType)) throw new Error("Unsupported normalized outcome type")
  if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) throw new Error("Outcome confidence must be between 0 and 1")
  if (!(input.observedAt instanceof Date) || Number.isNaN(input.observedAt.getTime())) throw new Error("Outcome observedAt must be a valid Date")
  validateDate(input.createdAt, "Outcome createdAt")
  canonicalJson(input.rawEventPayload, "Outcome raw event payload")
  canonicalJson(input.evidenceRefs, "Outcome evidence references")
}

function validateArtifactLink(input: QualificationFeedbackArtifactLinkInput): void {
  validateRequiredStrings(input, ["id", "tenantId", "leadId", "artifactType", "artifactId", "artifactVersion", "artifactFingerprint"])
  if (input.parent) validateRequiredStrings(input.parent, ["artifactType", "artifactId", "artifactVersion", "artifactFingerprint"])
  validateDate(input.createdAt, "Artifact link createdAt")
  canonicalJson(input.metadata, "Artifact link metadata")
}

async function requireExactParent(client: PrismaClient, input: QualificationFeedbackArtifactLinkInput): Promise<void> {
  const parent = input.parent as QualificationFeedbackArtifactIdentity
  const resolved = await client.qualificationFeedbackLineage.findFirst({
    where: {
      tenantId: input.tenantId,
      leadId: input.leadId,
      artifactType: parent.artifactType,
      artifactId: parent.artifactId,
      artifactVersion: parent.artifactVersion,
      artifactFingerprint: parent.artifactFingerprint,
    },
  })
  if (!resolved) throw new Error("Artifact link requires an exact tenant-scoped parent artifact")
}

function findArtifactVersion(client: PrismaClient, input: QualificationFeedbackArtifactLinkInput) {
  return client.qualificationFeedbackLineage.findFirst({
    where: {
      tenantId: input.tenantId,
      leadId: input.leadId,
      artifactType: input.artifactType,
      artifactId: input.artifactId,
      artifactVersion: input.artifactVersion,
    },
  })
}

function assertSameArtifactLink(
  row: Awaited<ReturnType<typeof findArtifactVersion>> & {},
  input: QualificationFeedbackArtifactLinkInput,
): void {
  const parent = input.parent ?? null
  const matches = row.artifactFingerprint === input.artifactFingerprint
    && row.parentArtifactType === (parent?.artifactType ?? null)
    && row.parentArtifactId === (parent?.artifactId ?? null)
    && row.parentArtifactVersion === (parent?.artifactVersion ?? null)
    && row.parentArtifactFingerprint === (parent?.artifactFingerprint ?? null)
    && canonicalJson(row.metadata, "Stored artifact metadata") === canonicalJson(input.metadata, "Artifact link metadata")
  if (!matches) throw new Error("Conflicting immutable artifact link")
}

function artifactLinkData(input: QualificationFeedbackArtifactLinkInput): Prisma.QualificationFeedbackLineageCreateInput {
  return {
    id: input.id,
    tenantId: input.tenantId,
    leadId: input.leadId,
    artifactType: input.artifactType,
    artifactId: input.artifactId,
    artifactVersion: input.artifactVersion,
    artifactFingerprint: input.artifactFingerprint,
    parentArtifactType: input.parent?.artifactType,
    parentArtifactId: input.parent?.artifactId,
    parentArtifactVersion: input.parent?.artifactVersion,
    parentArtifactFingerprint: input.parent?.artifactFingerprint,
    metadata: input.metadata as Prisma.InputJsonValue,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  }
}

function findOutcome(client: PrismaClient, tenantId: string, providerEventId: string) {
  return client.normalizedOutcomeEvent.findFirst({ where: { tenantId, providerEventId } })
}

function assertSameOutcome(
  row: Awaited<ReturnType<typeof findOutcome>> & {},
  input: NormalizedOutcomeEventInput,
): void {
  const matches = row.leadId === input.leadId
    && row.contactId === (input.contactId ?? null)
    && row.campaignId === (input.campaignId ?? null)
    && row.channel === input.channel
    && row.outcomeType === input.outcomeType
    && row.confidence === input.confidence
    && row.observedAt.getTime() === input.observedAt.getTime()
    && canonicalJson(row.rawEventPayload, "Stored outcome payload") === canonicalJson(input.rawEventPayload, "Outcome raw event payload")
    && canonicalJson(row.evidenceRefs, "Stored outcome evidence") === canonicalJson(input.evidenceRefs, "Outcome evidence references")
  if (!matches) throw new Error("Conflicting normalized outcome replay")
}

function outcomeData(input: NormalizedOutcomeEventInput): Prisma.NormalizedOutcomeEventCreateInput {
  return {
    id: input.id,
    tenantId: input.tenantId,
    leadId: input.leadId,
    contactId: input.contactId,
    campaignId: input.campaignId,
    channel: input.channel,
    outcomeType: input.outcomeType,
    providerEventId: input.providerEventId,
    confidence: input.confidence,
    observedAt: input.observedAt,
    rawEventPayload: input.rawEventPayload as Prisma.InputJsonValue,
    evidenceRefs: input.evidenceRefs as Prisma.InputJsonValue,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  }
}

function toArtifactLink(row: NonNullable<Awaited<ReturnType<typeof findArtifactVersion>>>): QualificationFeedbackArtifactLink {
  const parent = row.parentArtifactType && row.parentArtifactId && row.parentArtifactVersion && row.parentArtifactFingerprint
    ? {
        artifactType: row.parentArtifactType,
        artifactId: row.parentArtifactId,
        artifactVersion: row.parentArtifactVersion,
        artifactFingerprint: row.parentArtifactFingerprint,
      }
    : null
  return {
    id: row.id,
    tenantId: row.tenantId,
    leadId: row.leadId,
    artifactType: row.artifactType,
    artifactId: row.artifactId,
    artifactVersion: row.artifactVersion,
    artifactFingerprint: row.artifactFingerprint,
    parent,
    metadata: row.metadata,
    createdAt: row.createdAt,
  }
}

function toOutcome(row: NonNullable<Awaited<ReturnType<typeof findOutcome>>>): NormalizedOutcomeEvent {
  return {
    id: row.id,
    tenantId: row.tenantId,
    leadId: row.leadId,
    contactId: row.contactId,
    campaignId: row.campaignId,
    channel: row.channel,
    outcomeType: row.outcomeType as NormalizedOutcomeEvent["outcomeType"],
    providerEventId: row.providerEventId,
    confidence: row.confidence,
    observedAt: row.observedAt,
    rawEventPayload: row.rawEventPayload,
    evidenceRefs: row.evidenceRefs,
    createdAt: row.createdAt,
  }
}

function compareLineageItems(
  left: { occurredAt: Date; kind: "ARTIFACT_LINK" | "OUTCOME"; id: string },
  right: { occurredAt: Date; kind: "ARTIFACT_LINK" | "OUTCOME"; id: string },
): number {
  return left.occurredAt.getTime() - right.occurredAt.getTime()
    || left.kind.localeCompare(right.kind)
    || left.id.localeCompare(right.id)
}

function validateRequiredStrings<T extends object>(value: T, keys: ReadonlyArray<keyof T>): void {
  if (keys.some((key) => typeof value[key] !== "string" || !(value[key] as string).trim())) {
    throw new Error("Qualification feedback identities require complete non-empty strings")
  }
}

function validateDate(value: Date | undefined, label: string): void {
  if (value !== undefined && (!(value instanceof Date) || Number.isNaN(value.getTime()))) throw new Error(`${label} must be a valid Date`)
}

function validateOptionalString(value: string | null | undefined, label: string): void {
  if (value !== undefined && value !== null && !value.trim()) throw new Error(`${label} must be non-empty when supplied`)
}

function canonicalJson(value: unknown, label: string): string {
  try {
    assertStrictJsonValue(value, label)
    const serialized = JSON.stringify(sortJson(value))
    if (serialized === undefined) throw new Error("not JSON")
    return serialized
  } catch {
    throw new Error(`${label} must be valid JSON`)
  }
}

function assertStrictJsonValue(value: unknown, label: string, seen = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${label} must contain only finite JSON numbers`)
    return
  }
  if (typeof value !== "object") throw new Error(`${label} must contain only JSON values`)
  if (seen.has(value)) throw new Error(`${label} must not contain circular references`)
  seen.add(value)
  if (Array.isArray(value)) {
    value.forEach((item) => assertStrictJsonValue(item, label, seen))
  } else {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) throw new Error(`${label} must contain plain JSON objects`)
    for (const [key, nested] of Object.entries(value)) {
      if (nested === undefined) throw new Error(`${label} must not contain undefined values (${key})`)
      assertStrictJsonValue(nested, label, seen)
    }
  }
  seen.delete(value)
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, nested]) => [key, sortJson(nested)]))
  }
  return value
}

function isUniqueConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002")
}
