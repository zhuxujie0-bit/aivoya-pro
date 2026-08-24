import type { UploadView } from '@aivoya/contracts'

export type ContentAssetImageBatchRejectionCode =
  | 'UPLOAD_NOT_COMPLETED'
  | 'IMAGE_TYPE_UNSUPPORTED'
  | 'IMAGE_TOO_LARGE'
  | 'UPLOAD_METADATA_INCOMPLETE'
  | 'DUPLICATE_SHA256'

export interface AdmittedContentAssetImage {
  readonly sourceId: string
  readonly originalName: string
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  readonly sha256: string
  readonly sizeBytes: number
}

export interface ContentAssetImageBatchRejection {
  readonly sourceId: string
  readonly code: ContentAssetImageBatchRejectionCode
}

const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

export function admitContentAssetImageBatch(uploads: readonly UploadView[]): {
  accepted: AdmittedContentAssetImage[]
  rejected: ContentAssetImageBatchRejection[]
} {
  if (uploads.length < 1 || uploads.length > 8) {
    throw new Error('CONTENT_ASSET_IMAGE_BATCH_INVALID')
  }
  const accepted: AdmittedContentAssetImage[] = []
  const rejected: ContentAssetImageBatchRejection[] = []
  const seenHashes = new Set<string>()

  for (const upload of [...uploads].sort((left, right) => left.id.localeCompare(right.id))) {
    if (upload.status !== 'COMPLETED') {
      rejected.push({ sourceId: upload.id, code: 'UPLOAD_NOT_COMPLETED' })
      continue
    }
    if (!upload.detectedMimeType || !supportedTypes.has(upload.detectedMimeType)) {
      rejected.push({ sourceId: upload.id, code: 'IMAGE_TYPE_UNSUPPORTED' })
      continue
    }
    if (!upload.verifiedSize || !upload.sha256) {
      rejected.push({ sourceId: upload.id, code: 'UPLOAD_METADATA_INCOMPLETE' })
      continue
    }
    const sizeBytes = Number(upload.verifiedSize)
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes > 15 * 1024 * 1024) {
      rejected.push({ sourceId: upload.id, code: 'IMAGE_TOO_LARGE' })
      continue
    }
    if (seenHashes.has(upload.sha256)) {
      rejected.push({ sourceId: upload.id, code: 'DUPLICATE_SHA256' })
      continue
    }
    seenHashes.add(upload.sha256)
    accepted.push({
      sourceId: upload.id,
      originalName: upload.originalName,
      mimeType: upload.detectedMimeType as AdmittedContentAssetImage['mimeType'],
      sha256: upload.sha256,
      sizeBytes,
    })
  }

  return { accepted, rejected }
}
