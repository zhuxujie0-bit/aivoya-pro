import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SearchPlan, SearchImage } from '@aivoya/contracts'

export interface MaterializedImage {
  readonly path: string
  readonly mimeType: SearchImage['mimeType']
  dispose(): Promise<void>
}

export class ImageTransfer {
  constructor(private readonly options: {
    readonly assetRoot: string
    readonly getActivePlan: () => SearchPlan | undefined
  }) {}

  async materializeForUpload(localAssetId: string): Promise<MaterializedImage> {
    const plan = this.options.getActivePlan()
    const image = plan?.images.find((item) => item.localAssetId === localAssetId)
    const referenced = plan?.tasks.some((task) => task.enabled && task.imageAssetIds.includes(localAssetId))
    if (!plan || !image || !referenced) throw new Error('IMAGE_NOT_IN_ACTIVE_PLAN')
    const extension = extensionFor(image.mimeType)
    const sourcePath = join(this.options.assetRoot, plan.id, `${localAssetId}.${extension}`)
    const bytes = await readFile(sourcePath)
    if (bytes.byteLength > 10 * 1024 * 1024 || bytes.byteLength !== image.size) throw new Error('IMAGE_SIZE_MISMATCH')
    if (createHash('sha256').update(bytes).digest('hex') !== image.sha256) throw new Error('IMAGE_HASH_MISMATCH')
    if (detectMime(bytes) !== image.mimeType) throw new Error('IMAGE_MIME_MISMATCH')
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'aivoya-image-upload-'))
    const path = join(temporaryDirectory, `${crypto.randomUUID()}.${extension}`)
    await writeFile(path, bytes, { mode: 0o600 })
    return {
      path,
      mimeType: image.mimeType,
      dispose: () => rm(temporaryDirectory, { recursive: true, force: true }),
    }
  }
}

function detectMime(bytes: Buffer): SearchImage['mimeType'] | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}

function extensionFor(mimeType: SearchImage['mimeType']): 'jpg' | 'png' | 'webp' {
  if (mimeType === 'image/jpeg') return 'jpg'
  if (mimeType === 'image/png') return 'png'
  return 'webp'
}
