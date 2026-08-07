import { createHash } from "node:crypto"

import type { SalesMailCategory, SalesMailRoute } from "./sales-mail-types"

export const FILTERED_EMAIL_RETENTION_DAYS = 30
export const FILTERED_EMAIL_RESTORE_REASON = "filtered_mail_restore"

export function emailRestoreOverrideId(tenantId: string, emailIngestId: string, decisionId: string): string {
  const digest = createHash("sha256")
    .update(`restore\0${tenantId}\0${emailIngestId}\0${decisionId}`)
    .digest("hex")
  return `ec_${digest.slice(0, 40)}`
}

export type EmailIngestSourceState = "available" | "expired" | "restore_pending"

export interface EmailIngestRecord {
  id: string
  tenantId: string
  channelAccountId: string
  mailboxName: string
  uidValidity: string
  uid: string
  senderAddress: string
  senderName: string
  subject: string
  receivedAt: Date | null
  retentionExpiresAt: Date
  sourceState: EmailIngestSourceState
  createdAt: Date
}

export interface ReserveEmailIngestInput {
  tenantId: string
  channelAccountId: string
  mailboxName: string
  uidValidity: string
  uid: string
  senderAddress: string
  senderName: string
  subject: string
  receivedAt: Date | null
}

export interface EmailClassificationDecisionRecord {
  id: string
  tenantId: string
  emailIngestId: string
  category: SalesMailCategory
  confidence: number
  route: SalesMailRoute
  reasonCodes: string[]
  evidenceReferences: string[]
  ruleVersion: string
  classifierVersion: string
  modelVersion: string
  createdAt: Date
}

export interface RecordEmailClassificationDecisionInput {
  tenantId: string
  emailIngestId: string
  idempotencyKey: string
  category: SalesMailCategory
  confidence: number
  route: SalesMailRoute
  reasonCodes: readonly string[]
  evidenceReferences: readonly string[]
  ruleVersion: string
  classifierVersion: string
  modelVersion: string
}

export interface EmailClassificationOverrideRecord {
  id: string
  tenantId: string
  emailIngestId: string
  decisionId: string | null
  category: SalesMailCategory
  reason: string
  actorMemberId: string | null
  createdAt: Date
}

export interface RecordEmailClassificationOverrideInput {
  tenantId: string
  emailIngestId: string
  decisionId: string | null
  idempotencyKey: string
  category: SalesMailCategory
  reason: string
  actorMemberId: string | null
}

export interface QueueEmailRestoreInput {
  tenantId: string
  emailIngestId: string
  actorMemberId: string | null
}

export interface QueuedEmailRestore {
  emailIngestId: string
  sourceState: "restore_pending"
  channelAccountId: string
  mailboxName: string
  uidValidity: string
  uid: string
  overrideId: string
}

export type FilteredSalesMailCategory = Exclude<
  SalesMailCategory,
  "customer_buyer" | "qualified_prospect" | "uncertain"
>

export interface FilteredEmailClassificationRecord {
  ingestId: string
  senderAddress: string
  senderName: string
  subject: string
  receivedAt: string | null
  category: FilteredSalesMailCategory
  classificationConfidence: number
  reasonCodes: string[]
  retentionExpiresAt: string
  restoreState: "available" | "restore_pending" | "restored"
}

export interface FilteredEmailClassificationPage {
  items: FilteredEmailClassificationRecord[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface EmailClassificationRepository {
  findLatestDecision(input: {
    tenantId: string
    channelAccountId: string
    mailboxName: string
    uidValidity: string
    uid: string
  }): Promise<{
    ingest: EmailIngestRecord
    decision: EmailClassificationDecisionRecord
  } | null>
  reserveIngest(input: ReserveEmailIngestInput): Promise<{ ingest: EmailIngestRecord; reserved: boolean }>
  recordDecision(input: RecordEmailClassificationDecisionInput): Promise<EmailClassificationDecisionRecord>
  recordOverride(input: RecordEmailClassificationOverrideInput): Promise<EmailClassificationOverrideRecord>
  listFiltered(input: {
    tenantId: string
    category: FilteredSalesMailCategory | null
    query: string
    page: number
    pageSize: number
  }): Promise<FilteredEmailClassificationPage>
  queueRestore(input: QueueEmailRestoreInput): Promise<QueuedEmailRestore>
  cleanupExpiredFiltered(input: { tenantId: string; limit: number }): Promise<{ deleted: number }>
}

export type EmailClassificationRepositoryErrorCode =
  | "not_found"
  | "not_filtered"
  | "source_expired"
  | "uid_validity_changed"
  | "invalid_metadata"
  | "idempotency_conflict"

export class EmailClassificationRepositoryError extends Error {
  readonly code: EmailClassificationRepositoryErrorCode

  constructor(code: EmailClassificationRepositoryErrorCode, message: string) {
    super(message)
    this.name = "EmailClassificationRepositoryError"
    this.code = code
  }
}
