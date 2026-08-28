import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { Prisma, type PrismaClient } from "@prisma/client"
import type { RequestActor } from "./request-actor"

export interface ComposerAssetEnv {
  S3_ENDPOINT?: string
  S3_REGION?: string
  S3_BUCKET?: string
  S3_ACCESS_KEY_ID?: string
  S3_SECRET_ACCESS_KEY?: string
  S3_FORCE_PATH_STYLE?: string
}

export function isComposerAssetsApiPath(pathname: string): boolean {
  return pathname === "/api/v1/composer-assets"
    || /^\/api\/v1\/composer-assets\/[^/]+\/content$/.test(pathname)
    || /^\/api\/v1\/conversations\/[^/]+\/asset-workflow\/[^/]+$/.test(pathname)
}

export function createComposerAssetsHandler(input: { prisma: PrismaClient; actor: RequestActor; env: ComposerAssetEnv }) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const bindingMatch = url.pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/asset-workflow\/([^/]+)$/)
    if (bindingMatch && request.method === "POST") {
      return bindConversationAssetWorkflow(decodeURIComponent(bindingMatch[1]!), decodeURIComponent(bindingMatch[2]!), input)
    }
    if (request.method !== "GET") return json({ ok: false, error: { message: "Use GET." } }, 405)
    const contentMatch = url.pathname.match(/^\/api\/v1\/composer-assets\/([^/]+)\/content$/)
    if (contentMatch) return contentResponse(decodeURIComponent(contentMatch[1]!), input)
    const kind = url.searchParams.get("kind")?.toUpperCase()
    const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200)
    const library = url.searchParams.get("library")?.toUpperCase()
    return listResponse({ ...input, kind, library, query })
  }
}

interface RawArtifact {
  source: "PRODUCT_FILE" | "CONTENT_ASSET" | "WORKFLOW_ARTIFACT"
  productId: string | null
  productName: string | null
  status: "READY" | "APPROVED" | "UNASSOCIATED"
  objectKey: string
  id: string
  workflowRunId: string
  kind: string
  locale: string | null
  filename: string
  mimeType: string
  byteSize: bigint
  sha256: string
  createdAt: Date
}

async function listResponse(input: { prisma: PrismaClient; actor: RequestActor; env: ComposerAssetEnv; kind?: string; library?: string; query: string }): Promise<Response> {
  const rows = await tenantTransaction(input.prisma, input.actor.tenantId, (tx) => tx.$queryRaw<RawArtifact[]>(Prisma.sql`
    SELECT * FROM (
      SELECT 'WORKFLOW_ARTIFACT' AS source,a.id,a.workflow_run_id AS "workflowRunId",NULL::uuid AS "productId",NULL::text AS "productName",
        'UNASSOCIATED' AS status,a.kind::text AS kind,a.locale,a.filename,a.mime_type AS "mimeType",a.byte_size AS "byteSize",a.sha256,a.object_key AS "objectKey",a.created_at AS "createdAt"
      FROM content_asset_workflow_artifacts a JOIN background_jobs j ON j.id=a.workflow_run_id AND j.tenant_id=a.tenant_id
      WHERE a.tenant_id=${input.actor.tenantId}::uuid AND a.kind IN ('GENERATED_IMAGE','PDF') AND j.status='SUCCEEDED'
      UNION ALL
      SELECT 'PRODUCT_FILE',pf.id,NULL,pf.product_id,p.name,pf.status::text,pf.kind::text,NULL,pf.original_name,pf.mime_type,pf.size,pf.sha256,pf.object_key,pf.created_at
      FROM product_files pf JOIN products p ON p.id=pf.product_id AND p.tenant_id=pf.tenant_id
      WHERE pf.tenant_id=${input.actor.tenantId}::uuid AND pf.deleted_at IS NULL AND pf.status IN ('READY','PARSED') AND p.status='ACTIVE'
      UNION ALL
      SELECT 'CONTENT_ASSET',a.id,NULL,a.product_id,p.name,'APPROVED',a.kind::text,v.language,v.title,v.mime_type,v.size,v.sha256,v.object_key,v.created_at
      FROM content_assets a JOIN content_asset_versions v ON v.asset_id=a.id AND v.tenant_id=a.tenant_id AND v.version_number=a.current_version_number
      LEFT JOIN products p ON p.id=a.product_id AND p.tenant_id=a.tenant_id
      WHERE a.tenant_id=${input.actor.tenantId}::uuid AND a.status='APPROVED' AND v.object_key IS NOT NULL
    ) candidates ORDER BY "createdAt" DESC,id DESC LIMIT 300`))
  const filtered = rows.filter((row) => {
    const normalizedKind = row.kind === "PDF" || row.kind === "DOCUMENT" ? "DOCUMENT" : row.kind === "VIDEO" ? "VIDEO" : "IMAGE"
    if (input.kind && normalizedKind !== input.kind) return false
    if (input.library === "PRODUCT" && row.source !== "PRODUCT_FILE") return false
    if (input.library === "CONTENT" && row.source === "PRODUCT_FILE") return false
    if (input.query && !`${row.filename} ${row.productName ?? ""}`.toLowerCase().includes(input.query.toLowerCase())) return false
    return true
  }).slice(0, 100)
  return json({
    ok: true,
    assets: filtered.map((row) => ({
      source: row.source,
      id: row.id,
      workflowRunId: row.workflowRunId,
      productId: row.productId,
      productName: row.productName,
      filename: row.filename,
      mimeType: row.mimeType,
      kind: row.kind === "PDF" || row.kind === "DOCUMENT" ? "DOCUMENT" : row.kind === "VIDEO" ? "VIDEO" : "IMAGE",
      size: Number(row.byteSize),
      sha256: row.sha256,
      locale: row.locale,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      contentPath: `/api/v1/composer-assets/${encodeURIComponent(row.id)}/content`,
    })),
  })
}

async function bindConversationAssetWorkflow(conversationId: string, workflowRunId: string, input: { prisma: PrismaClient; actor: RequestActor }): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/iu.test(workflowRunId)) return json({ ok: false, error: { message: "Invalid workflow run id." } }, 400)
  const result = await input.prisma.$transaction(async (tx) => {
    const conversation = await tx.conversation.findFirst({ where: { tenantId: input.actor.tenantId, id: conversationId }, select: { campaignId: true } })
    if (!conversation?.campaignId) return { status: 404, message: "Conversation has no campaign product binding." }
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${input.actor.tenantId}, true)`
    const artifacts = await tx.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT COUNT(*)::bigint AS count FROM content_asset_workflow_artifacts
      WHERE tenant_id=${input.actor.tenantId}::uuid AND workflow_run_id=${workflowRunId}::uuid
        AND kind IN ('GENERATED_IMAGE','PDF')`)
    if (Number(artifacts[0]?.count ?? 0n) === 0) return { status: 404, message: "Workflow assets not found." }
    const campaign = await tx.campaign.findFirst({ where: { tenantId: input.actor.tenantId, id: conversation.campaignId }, select: { stats: true } })
    const stats = campaign?.stats && typeof campaign.stats === "object" && !Array.isArray(campaign.stats)
      ? campaign.stats as Record<string, unknown> : {}
    const updated = await tx.campaign.updateMany({
      where: { tenantId: input.actor.tenantId, id: conversation.campaignId },
      data: { stats: { ...stats, assetWorkflowRunId: workflowRunId, assetBindingState: "explicit", assetBoundAt: new Date().toISOString() } },
    })
    return updated.count === 1 ? { status: 200, message: "bound" } : { status: 404, message: "Campaign not found." }
  })
  return result.status === 200 ? json({ ok: true, workflowRunId }) : json({ ok: false, error: { message: result.message } }, result.status)
}

async function contentResponse(id: string, input: { prisma: PrismaClient; actor: RequestActor; env: ComposerAssetEnv }): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/iu.test(id)) return json({ ok: false, error: { message: "Invalid asset id." } }, 400)
  const rows = await tenantTransaction(input.prisma, input.actor.tenantId, (tx) => tx.$queryRaw<RawArtifact[]>(Prisma.sql`
    SELECT * FROM (
      SELECT 'WORKFLOW_ARTIFACT' AS source,a.id,a.workflow_run_id AS "workflowRunId",NULL::uuid AS "productId",NULL::text AS "productName",'UNASSOCIATED' AS status,
        a.kind::text AS kind,a.locale,a.filename,a.mime_type AS "mimeType",a.byte_size AS "byteSize",a.sha256,a.object_key AS "objectKey",a.created_at AS "createdAt"
      FROM content_asset_workflow_artifacts a JOIN background_jobs j ON j.id=a.workflow_run_id AND j.tenant_id=a.tenant_id
      WHERE a.tenant_id=${input.actor.tenantId}::uuid AND a.id=${id}::uuid AND a.kind IN ('GENERATED_IMAGE','PDF') AND j.status='SUCCEEDED'
      UNION ALL
      SELECT 'PRODUCT_FILE',pf.id,NULL,pf.product_id,p.name,pf.status::text,pf.kind::text,NULL,pf.original_name,pf.mime_type,pf.size,pf.sha256,pf.object_key,pf.created_at
      FROM product_files pf JOIN products p ON p.id=pf.product_id AND p.tenant_id=pf.tenant_id
      WHERE pf.tenant_id=${input.actor.tenantId}::uuid AND pf.id=${id}::uuid AND pf.deleted_at IS NULL AND pf.status IN ('READY','PARSED') AND p.status='ACTIVE'
      UNION ALL
      SELECT 'CONTENT_ASSET',a.id,NULL,a.product_id,p.name,'APPROVED',a.kind::text,v.language,v.title,v.mime_type,v.size,v.sha256,v.object_key,v.created_at
      FROM content_assets a JOIN content_asset_versions v ON v.asset_id=a.id AND v.tenant_id=a.tenant_id AND v.version_number=a.current_version_number
      LEFT JOIN products p ON p.id=a.product_id AND p.tenant_id=a.tenant_id
      WHERE a.tenant_id=${input.actor.tenantId}::uuid AND a.id=${id}::uuid AND a.status='APPROVED' AND v.object_key IS NOT NULL
    ) owned LIMIT 1`))
  const asset = rows[0]
  if (!asset) return json({ ok: false, error: { message: "Asset not found." } }, 404)
  const s3 = s3Client(input.env)
  const response = await s3.send(new GetObjectCommand({ Bucket: required(input.env.S3_BUCKET, "S3_BUCKET"), Key: asset.objectKey }))
  const body = response.Body as { transformToByteArray(): Promise<Uint8Array> } | undefined
  if (!body) return json({ ok: false, error: { message: "Asset bytes unavailable." } }, 404)
  const bytes = await body.transformToByteArray()
  if (bytes.byteLength !== Number(asset.byteSize)) return json({ ok: false, error: { message: "Asset size mismatch." } }, 409)
  return new Response(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": asset.mimeType,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `attachment; filename="${asset.filename.replace(/[^a-zA-Z0-9._-]/gu, "_")}"`,
      "Cache-Control": "private, max-age=60",
    },
  })
}

async function tenantTransaction<T>(prisma: PrismaClient, tenantId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
    return fn(tx)
  })
}

function s3Client(env: ComposerAssetEnv): S3Client {
  return new S3Client({
    endpoint: required(env.S3_ENDPOINT, "S3_ENDPOINT"),
    region: required(env.S3_REGION, "S3_REGION"),
    forcePathStyle: String(env.S3_FORCE_PATH_STYLE ?? "true").toLowerCase() !== "false",
    credentials: {
      accessKeyId: required(env.S3_ACCESS_KEY_ID, "S3_ACCESS_KEY_ID"),
      secretAccessKey: required(env.S3_SECRET_ACCESS_KEY, "S3_SECRET_ACCESS_KEY"),
    },
  })
}

function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`${name} is required`)
  return value.trim()
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}
