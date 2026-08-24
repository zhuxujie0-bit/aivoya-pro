import type { Prisma } from '../generated/prisma/client.js'

export type UploadStoreErrorCode = 'UPLOAD_NOT_FOUND' | 'UPLOAD_STATE_CONFLICT'
export type FileUploadPurpose = 'GENERIC' | 'CONTENT_ASSET_WORKFLOW'

export class UploadStoreError extends Error {
  constructor(readonly code: UploadStoreErrorCode) {
    super(code)
    this.name = 'UploadStoreError'
  }
}

export interface CreateUploadRecord {
  readonly id: string
  readonly tenantId: string
  readonly purpose: FileUploadPurpose
  readonly providerKey: string
  readonly providerUploadId: string
  readonly objectKey: string
  readonly originalName: string
  readonly declaredMimeType: string
  readonly declaredSize: bigint
  readonly declaredSha256?: string
  readonly partSize: bigint
  readonly partCount: number
  readonly expiresAt: Date
  readonly createdById: string
}

export interface CompleteUploadRecord {
  readonly detectedMimeType: string
  readonly verifiedSize: bigint
  readonly sha256: string
  readonly completedAt: Date
}

export interface ConsumeUploadRecord {
  readonly consumerType: 'PRODUCT_FILE' | 'CONTENT_ASSET_VERSION'
  readonly consumerId: string
  readonly consumedAt: Date
}

export class UploadStore {
  create(tx: Prisma.TransactionClient, input: CreateUploadRecord) {
    return tx.fileUpload.create({ data: input })
  }

  get(tx: Prisma.TransactionClient, id: string, requiredPurpose: FileUploadPurpose = 'GENERIC') {
    return tx.fileUpload.findFirst({ where: { id, purpose: requiredPurpose } })
  }

  async markVerifying(
    tx: Prisma.TransactionClient,
    id: string,
    now: Date,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    await this.transition(tx, id, requiredPurpose, {
      status: { in: ['INITIATED', 'UPLOADING'] },
      expiresAt: { gt: now },
      consumedAt: null,
    }, { status: 'VERIFYING' })
    return this.getRequired(tx, id, requiredPurpose)
  }

  async complete(
    tx: Prisma.TransactionClient,
    id: string,
    input: CompleteUploadRecord,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    await this.transition(tx, id, requiredPurpose, { status: 'VERIFYING', consumedAt: null }, {
      status: 'COMPLETED',
      detectedMimeType: input.detectedMimeType,
      verifiedSize: input.verifiedSize,
      sha256: input.sha256,
      completedAt: input.completedAt,
    })
    return this.getRequired(tx, id, requiredPurpose)
  }

  async abort(
    tx: Prisma.TransactionClient,
    id: string,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    await this.transition(tx, id, requiredPurpose, {
      status: { in: ['INITIATED', 'UPLOADING', 'VERIFYING'] },
      consumedAt: null,
    }, { status: 'ABORTED' })
    return this.getRequired(tx, id, requiredPurpose)
  }

  async fail(
    tx: Prisma.TransactionClient,
    id: string,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    await this.transition(
      tx,
      id,
      requiredPurpose,
      { status: 'VERIFYING', consumedAt: null },
      { status: 'FAILED' },
    )
    return this.getRequired(tx, id, requiredPurpose)
  }

  async expire(
    tx: Prisma.TransactionClient,
    id: string,
    now: Date,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    await this.transition(tx, id, requiredPurpose, {
      status: { in: ['INITIATED', 'UPLOADING', 'VERIFYING'] },
      expiresAt: { lte: now },
      consumedAt: null,
    }, { status: 'EXPIRED' })
    return this.getRequired(tx, id, requiredPurpose)
  }

  async consume(
    tx: Prisma.TransactionClient,
    id: string,
    input: ConsumeUploadRecord,
    requiredPurpose: FileUploadPurpose = 'GENERIC',
  ) {
    await this.transition(tx, id, requiredPurpose, { status: 'COMPLETED', consumedAt: null }, input)
    return this.getRequired(tx, id, requiredPurpose)
  }

  private async transition(
    tx: Prisma.TransactionClient,
    id: string,
    requiredPurpose: FileUploadPurpose,
    where: Prisma.FileUploadWhereInput,
    data: Prisma.FileUploadUpdateManyMutationInput,
  ): Promise<void> {
    const result = await tx.fileUpload.updateMany({
      where: { id, purpose: requiredPurpose, ...where },
      data,
    })
    if (result.count === 1) return
    const existsForPurpose = await tx.fileUpload.findFirst({
      where: { id, purpose: requiredPurpose },
      select: { id: true },
    })
    throw new UploadStoreError(existsForPurpose ? 'UPLOAD_STATE_CONFLICT' : 'UPLOAD_NOT_FOUND')
  }

  private async getRequired(
    tx: Prisma.TransactionClient,
    id: string,
    requiredPurpose: FileUploadPurpose,
  ) {
    const upload = await this.get(tx, id, requiredPurpose)
    if (!upload) throw new UploadStoreError('UPLOAD_NOT_FOUND')
    return upload
  }
}
