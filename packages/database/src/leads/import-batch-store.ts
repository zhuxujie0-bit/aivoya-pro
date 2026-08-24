import type {
  LeadCandidatePayload,
  LeadImportCommitResponse,
  LeadImportPreviewResponse,
} from '@aivoya/contracts'
import type { Prisma as PrismaTypes } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import { withTenantTransaction } from '../tenant-transaction.js'
import { LeadStore, type LeadCommitResolution, type LeadPreviewItem } from './lead-store.js'

export type ImportBatchStoreErrorCode =
  | 'IMPORT_BATCH_PAYLOAD_MISMATCH'
  | 'IMPORT_BATCH_NOT_FOUND'
  | 'IMPORT_BATCH_EXPIRED'

export class ImportBatchStoreError extends Error {
  constructor(readonly code: ImportBatchStoreErrorCode) {
    super(code)
    this.name = 'ImportBatchStoreError'
  }
}

export class ImportBatchStore {
  constructor(private readonly leads = new LeadStore()) {}

  async createPreview(
    context: TenantTransactionContext,
    input: {
      clientBatchId: string
      requestHash: string
      candidates: readonly LeadCandidatePayload[]
    },
  ): Promise<LeadImportPreviewResponse> {
    return withTenantTransaction(context, (tx) => this.createPreviewInTransaction(tx, context, input))
  }

  async createPreviewInTransaction(
    tx: PrismaTypes.TransactionClient,
    context: TenantTransactionContext,
    input: {
      clientBatchId: string
      requestHash: string
      candidates: readonly LeadCandidatePayload[]
    },
  ): Promise<LeadImportPreviewResponse> {
    const existing = await tx.leadImportBatch.findUnique({
      where: { tenantId_clientBatchId: { tenantId: context.tenantId, clientBatchId: input.clientBatchId } },
    })
    if (existing) {
      if (existing.requestHash !== input.requestHash) {
        throw new ImportBatchStoreError('IMPORT_BATCH_PAYLOAD_MISMATCH')
      }
      const existingItems = await tx.leadImportItem.findMany({
        where: { batchId: existing.id }, orderBy: { createdAt: 'asc' },
      })
      return previewResponse(existing, existingItems.map(itemPreview))
    }

    const items: LeadPreviewItem[] = []
    for (const candidate of input.candidates) {
      items.push(await this.leads.previewCandidate(tx, candidate))
    }
    const batch = await tx.leadImportBatch.create({
      data: {
        tenantId: context.tenantId,
        clientBatchId: input.clientBatchId,
        requestHash: input.requestHash,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
        createdById: context.actorId,
      },
    })
    await tx.leadImportItem.createMany({
      data: items.map((item, index) => ({
        tenantId: context.tenantId,
        batchId: batch.id,
        candidateId: item.candidateId,
        candidate: asJson(input.candidates[index]),
        disposition: item.disposition,
        matchLeadId: item.matchLeadId,
        conflicts: asJson(item.conflicts),
        errors: asJson(item.errors),
      })),
    })
    return previewResponse(batch, items)
  }

  async commit(
    context: TenantTransactionContext,
    batchId: string,
    resolutions: Readonly<Record<string, readonly LeadCommitResolution[]>> = {},
  ): Promise<LeadImportCommitResponse> {
    return withTenantTransaction(context, (tx) => this.commitInTransaction(tx, context, batchId, resolutions))
  }

  async commitInTransaction(
    tx: PrismaTypes.TransactionClient,
    context: TenantTransactionContext,
    batchId: string,
    resolutions: Readonly<Record<string, readonly LeadCommitResolution[]>> = {},
  ): Promise<LeadImportCommitResponse> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM lead_import_batches WHERE id = ${batchId}::uuid FOR UPDATE
    `
    if (rows.length === 0) throw new ImportBatchStoreError('IMPORT_BATCH_NOT_FOUND')
    const batch = await tx.leadImportBatch.findUnique({
      where: { id: batchId },
    })
    if (!batch) throw new ImportBatchStoreError('IMPORT_BATCH_NOT_FOUND')
    if (batch.status === 'COMPLETED' && batch.result) {
      return batch.result as unknown as LeadImportCommitResponse
    }
    if (batch.expiresAt <= new Date()) {
      await tx.leadImportBatch.update({ where: { id: batch.id }, data: { status: 'EXPIRED' } })
      throw new ImportBatchStoreError('IMPORT_BATCH_EXPIRED')
    }

    const items = await tx.leadImportItem.findMany({
      where: { batchId: batch.id }, orderBy: { createdAt: 'asc' },
    })
    const committed = []
    for (const item of items) {
      const candidate = item.candidate as unknown as LeadCandidatePayload
      const result = await this.leads.commitCandidate(tx, candidate, {
        disposition: item.disposition as LeadPreviewItem['disposition'],
        matchLeadId: item.matchLeadId,
        resolutions: resolutions[item.candidateId] ?? [],
        actorId: context.actorId,
      })
      committed.push(result)
      await tx.leadImportItem.update({
        where: { id: item.id },
        data: { committedLeadId: result.leadId, commitResult: asJson(result) },
      })
    }

    const completedAt = new Date()
    const response: LeadImportCommitResponse = {
      batchId: batch.id,
      completedAt: completedAt.toISOString(),
      items: committed,
      summary: {
        created: committed.filter(({ disposition }) => disposition === 'create').length,
        enriched: committed.filter(({ disposition }) => disposition === 'enrich').length,
        unchanged: committed.filter(({ disposition }) => disposition === 'unchanged').length,
        conflicted: committed.filter(({ disposition }) => disposition === 'conflict').length,
        failed: committed.filter(({ disposition }) => disposition === 'invalid' || disposition === 'forbidden').length,
      },
    }
    await tx.leadImportBatch.update({
      where: { id: batch.id },
      data: { status: 'COMPLETED', completedAt, result: asJson(response) },
    })
    return response
  }
}

function itemPreview(item: {
  candidateId: string
  disposition: string
  matchLeadId: string | null
  conflicts: unknown
  errors: unknown
}): LeadPreviewItem {
  return {
    candidateId: item.candidateId,
    disposition: item.disposition as LeadPreviewItem['disposition'],
    matchLeadId: item.matchLeadId,
    conflicts: item.conflicts as LeadPreviewItem['conflicts'],
    errors: item.errors as string[],
  }
}

function previewResponse(
  batch: { id: string; clientBatchId: string; expiresAt: Date },
  items: LeadPreviewItem[],
): LeadImportPreviewResponse {
  return {
    batchId: batch.id,
    clientBatchId: batch.clientBatchId,
    expiresAt: batch.expiresAt.toISOString(),
    items,
    summary: {
      create: count(items, 'create'),
      enrich: count(items, 'enrich'),
      unchanged: count(items, 'unchanged'),
      conflict: count(items, 'conflict'),
      invalid: count(items, 'invalid'),
      forbidden: count(items, 'forbidden'),
    },
  }
}

function count(items: readonly LeadPreviewItem[], disposition: LeadPreviewItem['disposition']): number {
  return items.filter((item) => item.disposition === disposition).length
}

function asJson(value: unknown): PrismaTypes.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as PrismaTypes.InputJsonValue
}
