import { createHash } from "node:crypto"

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { Prisma, type PrismaClient } from "@prisma/client"
import { decideAutomaticAttachments, type AutomaticAttachmentCandidate, type AutomaticAttachmentDecision } from "./automatic-attachment-policy"
import type { ConversationReplyAttachment } from "./conversation-transport"
import type { ComposerAssetEnv } from "./composer-assets-api"

export interface ResolvedAutomaticAttachments {
  decision: AutomaticAttachmentDecision
  attachments: ConversationReplyAttachment[]
}

export function createAutomaticAttachmentResolver(input: { prisma: PrismaClient; env: ComposerAssetEnv; s3?: S3Client }) {
  return async (request: {
    tenantId: string
    conversationId: string
    customerText: string
    language?: string | null
  }): Promise<ResolvedAutomaticAttachments> => {
    const context = await input.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${request.tenantId}, true)`
      const rows = await tx.$queryRaw<Array<{
        workflowRunId: string
        id: string
        kind: string
        locale: string | null
        filename: string
        mimeType: string
        byteSize: bigint
        sha256: string
        objectKey: string
        createdAt: Date
      }>>(Prisma.sql`
        SELECT a.workflow_run_id AS "workflowRunId",a.id,a.kind,a.locale,a.filename,
          a.mime_type AS "mimeType",a.byte_size AS "byteSize",a.sha256,a.object_key AS "objectKey",a.created_at AS "createdAt"
        FROM "Conversation" c
        JOIN "Campaign" cp ON cp.id=c."campaignId" AND cp."tenantId"=c."tenantId"
        JOIN content_asset_workflow_artifacts a
          ON a.workflow_run_id=(cp.stats->>'assetWorkflowRunId')::uuid AND a.tenant_id=c."tenantId"::uuid
        JOIN background_jobs j ON j.id=a.workflow_run_id AND j.tenant_id=a.tenant_id
        WHERE c."tenantId"=${request.tenantId} AND c.id=${request.conversationId}
          AND a.kind IN ('GENERATED_IMAGE','PDF') AND j.status='SUCCEEDED'
        ORDER BY a.created_at DESC,a.id DESC`)
      return rows
    })
    const runId = context[0]?.workflowRunId ?? null
    const candidates: AutomaticAttachmentCandidate[] = context.map((row) => ({
      id: row.id,
      source: "WORKFLOW_ARTIFACT",
      productId: `workflow:${row.workflowRunId}`,
      kind: row.kind === "PDF" ? "DOCUMENT" : "IMAGE",
      filename: row.filename,
      mimeType: row.mimeType,
      size: Number(row.byteSize),
      sha256: row.sha256,
      locale: row.locale,
      status: "APPROVED",
      version: row.sha256,
      updatedAt: row.createdAt.toISOString(),
    }))
    const decision = decideAutomaticAttachments({
      productId: runId ? `workflow:${runId}` : null,
      customerText: request.customerText,
      language: request.language,
      candidates,
    })
    if (decision.decision !== "ATTACHED") return { decision, attachments: [] }
    const s3 = input.s3 ?? client(input.env)
    const attachments: ConversationReplyAttachment[] = []
    for (const selected of decision.attachments) {
      const metadata = context.find((row) => row.id === selected.id)
      if (!metadata) throw new Error("Automatic attachment binding became stale")
      const response = await s3.send(new GetObjectCommand({ Bucket: required(input.env.S3_BUCKET, "S3_BUCKET"), Key: metadata.objectKey }))
      const body = response.Body as { transformToByteArray(): Promise<Uint8Array> } | undefined
      if (!body) throw new Error("Automatic attachment bytes are unavailable")
      const bytes = Buffer.from(await body.transformToByteArray())
      if (bytes.byteLength !== selected.size) throw new Error("Automatic attachment size mismatch")
      const sha256 = createHash("sha256").update(bytes).digest("hex")
      if (sha256 !== selected.sha256) throw new Error("Automatic attachment SHA256 mismatch")
      attachments.push({ filename: selected.filename, contentType: selected.mimeType, content: bytes, size: bytes.byteLength })
    }
    return { decision, attachments }
  }
}

function client(env: ComposerAssetEnv): S3Client {
  return new S3Client({
    endpoint: required(env.S3_ENDPOINT, "S3_ENDPOINT"), region: required(env.S3_REGION, "S3_REGION"),
    forcePathStyle: String(env.S3_FORCE_PATH_STYLE ?? "true").toLowerCase() !== "false",
    credentials: { accessKeyId: required(env.S3_ACCESS_KEY_ID, "S3_ACCESS_KEY_ID"), secretAccessKey: required(env.S3_SECRET_ACCESS_KEY, "S3_SECRET_ACCESS_KEY") },
  })
}
function required(value: string | undefined, name: string): string { if (!value?.trim()) throw new Error(`${name} is required`); return value.trim() }
