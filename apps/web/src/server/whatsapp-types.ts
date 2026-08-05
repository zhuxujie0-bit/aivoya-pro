import type { RequestActor } from "./request-actor"

export type WhatsAppAccountStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "action-required"
  | "stopped"
  | "deleting"
  | "error"

export type WhatsAppJobType = "start-session" | "stop-session" | "delete-session" | "send-text"
export type WhatsAppJobStatus = "pending" | "processing" | "completed" | "retryable" | "failed"
export type WhatsAppEventType = "qr" | "pairing-code" | "session-status" | "message-received" | "message-ack"
export type WhatsAppEventStatus = "pending" | "processing" | "completed" | "failed"
export type WhatsAppMessageStatus =
  | "pending"
  | "sending"
  | "provider-accepted"
  | "sent"
  | "delivered"
  | "read"
  | "manual-review"
  | "failed"
export type WhatsAppAcknowledgementStatus = "sent" | "delivered" | "read"
export type WhatsAppPayload = Record<string, unknown>

export interface WhatsAppAccountRecord {
  id: string
  tenantId: string
  ownerUserId: string
  sessionKey: string
  phoneNumber: string | null
  displayName: string
  status: WhatsAppAccountStatus
  engine: string
  credentialStorageKey: string
  dailyLimit: number
  sentToday: number
  sentTodayDate: string
  lastConnectedAt: Date | null
  lastDisconnectedAt: Date | null
  lastActivityAt: Date | null
  lastError: string | null
  workerId: string | null
  workerHeartbeatAt: Date | null
  authAttemptStartedAt: Date | null
  authAttemptExpiresAt: Date | null
  reconnectAllowedAt: Date | null
  consecutiveAuthFailures: number
  createdAt: Date
  updatedAt: Date
}

export interface WhatsAppJobRecord {
  id: string
  tenantId: string
  accountId: string
  type: WhatsAppJobType
  payload: WhatsAppPayload
  idempotencyKey: string
  status: WhatsAppJobStatus
  attempts: number
  maxAttempts: number
  availableAt: Date
  lockedAt: Date | null
  leaseExpiresAt: Date | null
  lockedBy: string | null
  lastError: string | null
  completedAt: Date | null
  failedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface WhatsAppEventRecord {
  id: string
  accountId: string
  providerEventId: string
  type: WhatsAppEventType
  payload: WhatsAppPayload
  status: WhatsAppEventStatus
  attempts: number
  maxAttempts: number
  availableAt: Date
  lockedAt: Date | null
  leaseExpiresAt: Date | null
  lockedBy: string | null
  processedAt: Date | null
  lastError: string | null
  createdAt: Date
}

export interface CreateWhatsAppAccountInput {
  sessionKey: string
  credentialStorageKey: string
  displayName?: string
  engine?: string
  dailyLimit?: number
}

export interface UpdateWhatsAppAccountInput {
  status?: WhatsAppAccountStatus
  phoneNumber?: string | null
  displayName?: string
  lastConnectedAt?: Date | null
  lastDisconnectedAt?: Date | null
  lastActivityAt?: Date | null
  lastError?: string | null
  authAttemptStartedAt?: Date | null
  authAttemptExpiresAt?: Date | null
  reconnectAllowedAt?: Date | null
  consecutiveAuthFailures?: number
}

export interface EnqueueWhatsAppJobInput {
  accountId: string
  type: WhatsAppJobType
  payload: WhatsAppPayload
  idempotencyKey: string
  availableAt?: Date
  maxAttempts?: number
}

export interface AcceptWhatsAppLifecycleInput extends EnqueueWhatsAppJobInput {
  actor: RequestActor
  status: WhatsAppAccountStatus
  authAttemptExpiresAt?: Date
}

export interface AcceptedWhatsAppLifecycle {
  account: WhatsAppAccountRecord
  job: WhatsAppJobRecord
}

export interface ClaimWhatsAppWorkInput {
  workerId: string
  now: Date
  leaseDurationMs: number
}

export interface EnqueueWhatsAppEventInput {
  accountId: string
  providerEventId: string
  type: WhatsAppEventType
  payload: WhatsAppPayload
  availableAt?: Date
  maxAttempts?: number
}

export interface PersistWhatsAppMessageInput {
  accountId: string
  externalChatId: string
  providerMessageId: string
  senderHandle: string
  senderName?: string
  text: string
  attachment?: { fileName: string; mimeType: string; data: string }
  occurredAt: Date
}

export interface PersistPendingWhatsAppMessageInput {
  accountId: string
  externalChatId: string
  recipientHandle: string
  text: string
  createdAt: Date
}

export interface PersistWhatsAppMessageResult {
  conversationId: string
  messageId: string
  duplicate: boolean
}

export interface WhatsAppRepository {
  createAccount(actor: RequestActor, input: CreateWhatsAppAccountInput): Promise<WhatsAppAccountRecord>
  listAccounts(actor: RequestActor): Promise<WhatsAppAccountRecord[]>
  findAccount(actor: RequestActor, accountId: string): Promise<WhatsAppAccountRecord | null>
  findOwnedAccount(actor: RequestActor, accountId: string): Promise<WhatsAppAccountRecord | null>
  findAccountBySessionKey(sessionKey: string): Promise<WhatsAppAccountRecord | null>
  updateOwnedAccount(actor: RequestActor, accountId: string, input: UpdateWhatsAppAccountInput): Promise<WhatsAppAccountRecord | null>
  updateAccountLifecycle(accountId: string, input: UpdateWhatsAppAccountInput): Promise<WhatsAppAccountRecord | null>
  deleteOwnedAccount(actor: RequestActor, accountId: string): Promise<boolean>
  recordHeartbeat(accountId: string, workerId: string, at: Date): Promise<boolean>
  incrementSentCounter(accountId: string, sentAt: Date): Promise<WhatsAppAccountRecord | null>
  acceptLifecycle(input: AcceptWhatsAppLifecycleInput): Promise<AcceptedWhatsAppLifecycle | null>

  enqueueJob(input: EnqueueWhatsAppJobInput): Promise<WhatsAppJobRecord>
  claimJob(input: ClaimWhatsAppWorkInput): Promise<WhatsAppJobRecord | null>
  completeJob(jobId: string, workerId: string, completedAt: Date): Promise<boolean>
  retryJob(jobId: string, workerId: string, availableAt: Date, lastError: string): Promise<boolean>
  failJob(jobId: string, workerId: string, failedAt: Date, lastError: string): Promise<boolean>

  enqueueEvent(input: EnqueueWhatsAppEventInput): Promise<WhatsAppEventRecord>
  claimEvent(input: ClaimWhatsAppWorkInput): Promise<WhatsAppEventRecord | null>
  completeEvent(eventId: string, workerId: string, processedAt: Date): Promise<boolean>
  failEvent(eventId: string, workerId: string, lastError: string, retryAt?: Date): Promise<boolean>

  persistInboundMessage(input: PersistWhatsAppMessageInput): Promise<PersistWhatsAppMessageResult>
  persistPendingMessage(input: PersistPendingWhatsAppMessageInput): Promise<PersistWhatsAppMessageResult>
  markMessageSent(messageId: string, accountId: string, providerMessageId: string, sentAt: Date): Promise<boolean>
  updateMessageAcknowledgement(accountId: string, providerMessageId: string, status: WhatsAppAcknowledgementStatus, at: Date): Promise<boolean>
}
