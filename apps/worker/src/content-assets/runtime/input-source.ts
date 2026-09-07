import { randomUUID } from 'node:crypto'
import type { NodeConfig } from '@aivoya/config'
import type { UploadView } from '@aivoya/contracts'
import {
  ContentAssetWorkflowStore,
  EventStore,
  OutboxStore,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'

import type {
  ContentAssetObjectStorePort,
  ContentAssetPipelineInput,
  ContentAssetUploadCandidate,
} from '../orchestration/types.js'
import type { ContentAssetWorkflowInputSourcePort } from '../../processors/content-asset-to-pdf.processor.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

// Runtime-only (frozen) image + copy profile versions the pipeline stamps into provenance.
const IMAGE_PROMPT = 'Studio product photograph on a clean neutral background, faithful to the '
  + 'provided product reference images; realistic materials and proportions, soft even lighting, '
  + 'no added text, no logos, no people.'
// r9/1 -> r10/1: must match the bump in runtime/providers.ts (createContentAssetImageGenerationPort's
// live and offline identities) — the live request shape changed from text-only generation to an
// edits call that actually attaches reference images, so pre-bump checkpoints must never be treated
// as reusable for a post-bump request. See the comment on that port's identity for the full reasoning.
const IMAGE_PROMPT_PROFILE = 'r10/1'
const IMAGE_PROVIDER_PROFILE = 'r10/1'
const COPY_PROMPT_PROFILE = 'copy-prompt/1'
const COPY_MODEL_PROFILE = 'copy/1'
const REGION_PROFILE_VERSIONS = { 'zh-CN': 'zh/1', 'en-US': 'en/1' } as const

/**
 * Assembles the ContentAssetPipelineInput from the persisted workflow run: reads the run's
 * INPUT_IMAGE artifacts + their upload rows, derives each image's pixel dimensions from bytes,
 * and stamps the frozen image/copy profile versions the downstream stages expect.
 */
export function createContentAssetInputSource(
  config: NodeConfig,
  objects: ContentAssetObjectStorePort,
): ContentAssetWorkflowInputSourcePort {
  const reliable = config.reliability
  const store = new ContentAssetWorkflowStore(
    new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    }),
    new EventStore(),
  )

  const run = <T>(tenantId: string, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    withTenantTransaction({ tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }, callback)

  return {
    async load({ tenantId, jobId, generation, attemptNumber, workflowRunId }) {
      const view = await run(tenantId, (tx) => store.getView(tx, jobId))
      const inputArtifacts = view.artifacts.filter((artifact) => artifact.kind === 'INPUT_IMAGE')
      if (inputArtifacts.length < 1) throw new Error('CONTENT_ASSET_NO_INPUT_IMAGES')

      const uploadIds = inputArtifacts.flatMap(({ uploadId }) => uploadId ? [uploadId] : [])
      // Derived evidence images are frozen as INPUT_IMAGE artifacts with uploadId=null and their
      // deterministic product-evidence object key. They need no FileUpload row: objects.get reads
      // their bytes through the same artifact boundary used by uploaded images.
      const uploadRows = uploadIds.length === 0 ? [] : await run(tenantId, (tx) =>
        tx.fileUpload.findMany({
          where: { tenantId, purpose: 'CONTENT_ASSET_WORKFLOW', id: { in: uploadIds } },
        }),
      )
      const uploadById = new Map(uploadRows.map((row) => [row.id, row]))

      const uploads: ContentAssetUploadCandidate[] = []
      for (const inputArtifact of inputArtifacts) {
        const row = inputArtifact.uploadId ? uploadById.get(inputArtifact.uploadId) : undefined
        const bytes = await objects.get({ artifact: inputArtifact, signal: new AbortController().signal })
        const dimensions = readImageDimensions(bytes)
        const uploadView = toUploadView(inputArtifact, row)
        uploads.push({
          upload: uploadView,
          width: dimensions.width,
          height: dimensions.height,
          privacyFlags: [],
          inputArtifact,
        })
      }

      return {
        schemaVersion: 'content-asset-workflow-runtime-input/1',
        tenantId,
        jobId,
        workflowRunId,
        jobGeneration: generation,
        attemptNumber,
        workflowVersion: view.workflowVersion,
        inputFingerprint: view.inputFingerprint,
        uploads,
        imageGeneration: {
          prompt: IMAGE_PROMPT,
          promptProfileVersion: IMAGE_PROMPT_PROFILE,
          providerProfileVersion: IMAGE_PROVIDER_PROFILE,
        },
        regionalCopy: {
          promptProfileVersion: COPY_PROMPT_PROFILE,
          modelProfileVersion: COPY_MODEL_PROFILE,
          regionProfileVersions: REGION_PROFILE_VERSIONS,
        },
      } satisfies ContentAssetPipelineInput
    },
  }
}

function toUploadView(
  inputArtifact: ContentAssetPipelineInput['uploads'][number]['inputArtifact'],
  row: { originalName?: string; sha256?: string | null; verifiedSize?: bigint | null; detectedMimeType?: string | null } | undefined,
): UploadView {
  const mimeType = normalizeImageMime(inputArtifact.mimeType)
  return {
    id: inputArtifact.uploadId ?? inputArtifact.artifactId,
    originalName: row?.originalName ?? inputArtifact.filename,
    declaredMimeType: mimeType,
    detectedMimeType: mimeType,
    declaredSize: inputArtifact.byteSize,
    verifiedSize: row?.verifiedSize ? row.verifiedSize.toString() : inputArtifact.byteSize,
    sha256: inputArtifact.sha256,
    status: 'COMPLETED',
    partSize: '5242880',
    partCount: 1,
    expiresAt: inputArtifact.createdAt,
    completedAt: inputArtifact.createdAt,
    createdAt: inputArtifact.createdAt,
  } as unknown as UploadView
}

function normalizeImageMime(mimeType: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp') return mimeType
  return 'image/png'
}

/** Minimal PNG/JPEG/WebP dimension reader; defaults to 1024×1024 when the header is unrecognised. */
function readImageDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // PNG: 8-byte signature, IHDR width/height at offset 16/20 (big-endian).
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  // JPEG: scan SOF0..SOF15 markers (skip C4/C8/CC).
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue }
      const marker = bytes[offset + 1]
      if (marker !== undefined && marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) }
      }
      offset += 2 + view.getUint16(offset + 2)
    }
  }
  return { width: 1024, height: 1024 }
}
