import type { Prisma } from '../generated/prisma/client.js'

export type UploadStoreErrorCode = 'UPLOAD_NOT_FOUND' | 'UPLOAD_STATE_CONFLICT'

export class UploadStoreError extends Error {
  constructor(readonly code: UploadStoreErrorCode) {
    super(code)
    this.name = 'UploadStoreError'
  }
}

export interface CreateUploadRecord {
  readonly id: string
  readonly tenantId: string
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

  get(tx: Prisma.TransactionClient, id: string) {
    return tx.fileUpload.findUnique({ where: { id } })
  }

  async markVerifying(tx: Prisma.TransactionClient, id: string, now: Date) {
    await this.transition(tx, id, {
      status: { in: ['INITIATED', 'UPLOADING'] },
      expiresAt: { gt: now },
      consumedAt: null,
    }, { status: 'VERIFYING' })
    return this.getRequired(tx, id)
  }

  async complete(tx: Prisma.TransactionClient, id: string, input: CompleteUploadRecord) {
    await this.transition(tx, id, { status: 'VERIFYING', consumedAt: null }, {
      status: 'COMPLETED',
      detectedMimeType: input.detectedMimeType,
      verifiedSize: input.verifiedSize,
      sha256: input.sha256,
      completedAt: input.completedAt,
    })
    return this.getRequired(tx, id)
  }

  async abort(tx: Prisma.TransactionClient, id: string) {
    await this.transition(tx, id, {
      status: { in: ['INITIATED', 'UPLOADING', 'VERIFYING'] },
      consumedAt: null,
    }, { status: 'ABORTED' })
    return this.getRequired(tx, id)
  }

  async fail(tx: Prisma.TransactionClient, id: string) {
    await this.transition(tx, id, { status: 'VERIFYING', consumedAt: null }, { status: 'FAILED' })
    return this.getRequired(tx, id)
  }

  async expire(tx: Prisma.TransactionClient, id: string, now: Date) {
    await this.transition(tx, id, {
      status: { in: ['INITIATED', 'UPLOADING', 'VERIFYING'] },
      expiresAt: { lte: now },
      consumedAt: null,
    }, { status: 'EXPIRED' })
    return this.getRequired(tx, id)
  }

  async consume(tx: Prisma.TransactionClient, id: string, input: ConsumeUploadRecord) {
    await this.transition(tx, id, { status: 'COMPLETED', consumedAt: null }, input)
    return this.getRequired(tx, id)
  }

  private async transition(
    tx: Prisma.TransactionClient,
    id: string,
    where: Prisma.FileUploadWhereInput,
    data: Prisma.FileUploadUpdateManyMutationInput,
  ): Promise<void> {
    const result = await tx.fileUpload.updateMany({ where: { id, ...where }, data })
    if (result.count !== 1) throw new UploadStoreError('UPLOAD_STATE_CONFLICT')
  }

  private async getRequired(tx: Prisma.TransactionClient, id: string) {
    const upload = await this.get(tx, id)
    if (!upload) throw new UploadStoreError('UPLOAD_NOT_FOUND')
    return upload
  }
}
