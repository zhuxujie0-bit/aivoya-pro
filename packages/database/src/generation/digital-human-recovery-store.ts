import type { Prisma } from '../generated/prisma/client.js'
import { canonicalValueHash } from '../idempotency/canonical-request.js'

export type DigitalHumanRecoveryStoreErrorCode =
  | 'DIGITAL_HUMAN_RECOVERY_INVALID'
  | 'DIGITAL_HUMAN_RECOVERY_FENCE_LOST'
  | 'DIGITAL_HUMAN_RECOVERY_CORRUPT'

export class DigitalHumanRecoveryStoreError extends Error {
  constructor(readonly code: DigitalHumanRecoveryStoreErrorCode) {
    super(code)
    this.name = 'DigitalHumanRecoveryStoreError'
  }
}

export type RecordDigitalHumanSubmittedInput = Readonly<{
  tenantId: string
  generationRecordId: string
  backgroundJobId: string
  jobGeneration: number
  submittedAttemptNumber: number
  providerId: string
  providerOperationId: string
  recoveryState: Prisma.InputJsonObject
}>

export type LoadDigitalHumanRecoveryInput = Readonly<{
  tenantId: string
  generationRecordId: string
  backgroundJobId: string
  jobGeneration: number
}>

export class DigitalHumanRecoveryStore {
  async recordSubmitted(
    tx: Prisma.TransactionClient,
    input: RecordDigitalHumanSubmittedInput,
  ): Promise<void> {
    validateRecordInput(input)
    const job = await tx.backgroundJob.findFirst({
      where: {
        tenantId: input.tenantId,
        id: input.backgroundJobId,
        generation: input.jobGeneration,
        status: 'RUNNING',
        generationRecord: { is: { id: input.generationRecordId } },
      },
      select: { id: true },
    })
    if (!job) throw new DigitalHumanRecoveryStoreError('DIGITAL_HUMAN_RECOVERY_FENCE_LOST')
    const recoveryStateHash = canonicalValueHash(input.recoveryState)
    await tx.digitalHumanRecovery.create({ data: {
      tenantId: input.tenantId,
      generationRecordId: input.generationRecordId,
      backgroundJobId: input.backgroundJobId,
      jobGeneration: input.jobGeneration,
      submittedAttemptNumber: input.submittedAttemptNumber,
      providerId: input.providerId,
      providerOperationId: input.providerOperationId,
      schemaVersion: 'digital-human-recovery/1',
      recoveryState: input.recoveryState,
      recoveryStateHash,
    } })
  }

  async load(
    tx: Prisma.TransactionClient,
    input: LoadDigitalHumanRecoveryInput,
  ): Promise<Prisma.JsonValue | null> {
    validateGeneration(input.jobGeneration)
    const row = await tx.digitalHumanRecovery.findFirst({
      where: {
        tenantId: input.tenantId,
        generationRecordId: input.generationRecordId,
        backgroundJobId: input.backgroundJobId,
        jobGeneration: input.jobGeneration,
        backgroundJob: { is: { generation: input.jobGeneration } },
      },
      select: { recoveryState: true, recoveryStateHash: true },
    })
    if (!row) return null
    if (canonicalValueHash(row.recoveryState) !== row.recoveryStateHash) {
      throw new DigitalHumanRecoveryStoreError('DIGITAL_HUMAN_RECOVERY_CORRUPT')
    }
    return row.recoveryState
  }
}

function validateRecordInput(input: RecordDigitalHumanSubmittedInput): void {
  validateGeneration(input.jobGeneration)
  if (!Number.isSafeInteger(input.submittedAttemptNumber) || input.submittedAttemptNumber <= 0
    || !input.providerId.trim() || input.providerId.length > 64
    || !/^[A-Za-z0-9_-]{1,256}$/u.test(input.providerOperationId)) {
    throw new DigitalHumanRecoveryStoreError('DIGITAL_HUMAN_RECOVERY_INVALID')
  }
}

function validateGeneration(generation: number): void {
  if (!Number.isSafeInteger(generation) || generation < 0) {
    throw new DigitalHumanRecoveryStoreError('DIGITAL_HUMAN_RECOVERY_INVALID')
  }
}
