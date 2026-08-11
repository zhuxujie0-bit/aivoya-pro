export const NORMALIZED_OUTCOME_TYPES = [
  "DELIVERED",
  "OPENED",
  "CLICKED",
  "REPLIED",
  "MEETING",
  "QUOTE",
  "WIN",
  "REJECTION",
  "BOUNCE",
  "UNSUBSCRIBE",
  "COMPLAINT",
  "NO_RESPONSE",
  "UNKNOWN",
] as const

export type NormalizedOutcomeType = (typeof NORMALIZED_OUTCOME_TYPES)[number]

export type QualificationFeedbackArtifactIdentity = {
  artifactType: string
  artifactId: string
  artifactVersion: string
  artifactFingerprint: string
}

export type QualificationFeedbackArtifactLinkInput = QualificationFeedbackArtifactIdentity & {
  id: string
  tenantId: string
  leadId: string
  parent?: QualificationFeedbackArtifactIdentity
  metadata: unknown
  createdAt?: Date
}

export type QualificationFeedbackArtifactLink = Omit<QualificationFeedbackArtifactLinkInput, "createdAt" | "parent"> & {
  parent: QualificationFeedbackArtifactIdentity | null
  createdAt: Date
}

export type NormalizedOutcomeEventInput = {
  id: string
  tenantId: string
  leadId: string
  contactId?: string | null
  campaignId?: string | null
  channel: string
  outcomeType: NormalizedOutcomeType
  providerEventId: string
  confidence: number
  observedAt: Date
  rawEventPayload: unknown
  evidenceRefs: unknown
  createdAt?: Date
}

export type NormalizedOutcomeEvent = Omit<NormalizedOutcomeEventInput, "createdAt"> & {
  contactId: string | null
  campaignId: string | null
  createdAt: Date
}

export type QualificationFeedbackLineageItem =
  | (QualificationFeedbackArtifactLink & { kind: "ARTIFACT_LINK"; occurredAt: Date })
  | (NormalizedOutcomeEvent & { kind: "OUTCOME"; occurredAt: Date })

export type QualificationFeedbackLineageRepository = {
  appendArtifactLink(input: QualificationFeedbackArtifactLinkInput): Promise<QualificationFeedbackArtifactLink>
  appendOutcome(input: NormalizedOutcomeEventInput): Promise<NormalizedOutcomeEvent>
  listByLead(tenantId: string, leadId: string): Promise<QualificationFeedbackLineageItem[]>
}
