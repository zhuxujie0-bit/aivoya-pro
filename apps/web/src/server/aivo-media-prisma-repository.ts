import { prisma } from "./db"
import type { PrismaClient } from "@prisma/client"
import type { MediaAssetRecord, MediaJobRecord, MediaRepository } from "./aivo-media-api"

const MEDIA_JOB_KIND = "media"

/**
 * Media jobs ride on the generic JobRun table (kind = "media"); the full
 * MediaJobRecord lives in the JSON payload so no schema change is needed.
 */
export function createPrismaMediaRepository(client: PrismaClient = prisma): MediaRepository {
  return {
    async saveJob(job) {
      await client.jobRun.upsert({
        where: { id: job.jobId },
        create: {
          id: job.jobId,
          tenantId: job.tenantId,
          kind: MEDIA_JOB_KIND,
          idempotencyKey: job.idempotencyKey,
          payload: JSON.parse(JSON.stringify(job)),
          status: job.state,
          lastError: job.error ?? null,
        },
        update: {
          payload: JSON.parse(JSON.stringify(job)),
          status: job.state,
          lastError: job.error ?? null,
        },
      })
    },
    async getJob(tenantId, jobId) {
      const row = await client.jobRun.findFirst({
        where: { tenantId, id: jobId, kind: MEDIA_JOB_KIND },
      })
      return row ? toMediaJobRecord(row.payload) : null
    },
    async updateJob(tenantId, jobId, patch) {
      const row = await client.jobRun.findFirst({
        where: { tenantId, id: jobId, kind: MEDIA_JOB_KIND },
      })
      if (!row) return
      const merged: MediaJobRecord = { ...toMediaJobRecord(row.payload)!, ...patch }
      await client.jobRun.update({
        where: { id: row.id },
        data: {
          payload: JSON.parse(JSON.stringify(merged)),
          status: merged.state,
          lastError: merged.error ?? null,
        },
      })
    },
    async createAsset(input) {
      const row = await client.contentAsset.create({
        data: {
          tenantId: input.tenantId,
          type: input.type,
          title: input.title,
          prompt: input.prompt,
          productId: input.productId,
          market: input.market,
          channel: input.channel,
          role: input.role,
          status: input.status,
          textContent: input.textContent,
          filePath: input.filePath,
          mimeType: input.mimeType,
          aivoJobId: input.aivoJobId,
          operation: input.operation,
          provider: input.provider,
        },
      })
      return toMediaAssetRecord(row)
    },
    async listAssets(tenantId) {
      const rows = await client.contentAsset.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
      })
      return rows.map(toMediaAssetRecord)
    },
    async getAsset(tenantId, id) {
      const row = await client.contentAsset.findFirst({ where: { tenantId, id } })
      return row ? toMediaAssetRecord(row) : null
    },
    async updateAsset(tenantId, id, patch) {
      const row = await client.contentAsset.findFirst({ where: { tenantId, id } })
      if (!row) return null
      const updated = await client.contentAsset.update({
        where: { id: row.id },
        data: { ...(patch.productId !== undefined ? { productId: patch.productId } : {}) },
      })
      return toMediaAssetRecord(updated)
    },
  }
}

function toMediaJobRecord(payload: unknown): MediaJobRecord | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  return payload as MediaJobRecord
}

type ContentAssetRow = {
  id: string
  tenantId: string
  type: string
  title: string
  prompt: string
  productId: string | null
  market: string
  channel: string
  role: string
  status: string
  textContent: string | null
  filePath: string | null
  mimeType: string | null
  aivoJobId: string | null
  operation: string | null
  provider: string | null
  createdAt: Date
  updatedAt: Date
}

function toMediaAssetRecord(row: ContentAssetRow): MediaAssetRecord {
  return {
    ...row,
    type: row.type as MediaAssetRecord["type"],
    provider: (row.provider ?? null) as MediaAssetRecord["provider"],
  }
}
