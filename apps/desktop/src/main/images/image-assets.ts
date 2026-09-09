import { createHash } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { SearchImageSchema, type SearchImage } from '@aivoya/contracts'

const MAX_IMAGE_SIZE = 10 * 1024 * 1024

export interface ImportedImageAsset extends SearchImage {
  readonly thumbnailDataUrl: string
}

export interface ImageUploadInput {
  readonly originalName: string
  readonly mimeType: SearchImage['mimeType']
  readonly bytes: Buffer
  readonly sha256: string
}

export class ImageAssetService {
  constructor(private readonly options: {
    readonly assetRoot: string
    readonly upload: (input: ImageUploadInput) => Promise<string>
    readonly thumbnail: (mimeType: SearchImage['mimeType'], bytes: Buffer) => string | Promise<string>
  }) {}

  async importFiles(taskId: string, paths: readonly string[], existingCount: number): Promise<ImportedImageAsset[]> {
    if (paths.length === 0) return []
    if (existingCount + paths.length > 5) throw new Error('IMAGE_LIMIT_EXCEEDED')
    const taskRoot = join(this.options.assetRoot, taskId)
    await mkdir(taskRoot, { recursive: true, mode: 0o700 })
    const imported: Array<ImportedImageAsset & { appPath: string }> = []
    const createdPaths: string[] = []
    try {
      for (const path of paths) {
        const bytes = await readFile(path)
        if (bytes.byteLength > MAX_IMAGE_SIZE) throw new Error('IMAGE_SIZE_EXCEEDED')
        const mimeType = detectMime(bytes)
        if (!mimeType) throw new Error('IMAGE_TYPE_UNSUPPORTED')
        const extension = extensionFor(mimeType)
        const localAssetId = crypto.randomUUID()
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        const appPath = join(taskRoot, `${localAssetId}.${extension}`)
        await writeFile(appPath, bytes, { mode: 0o600 })
        createdPaths.push(appPath)
        const uploadId = await this.options.upload({
          originalName: basename(path, extname(path)) + `.${extension}`,
          mimeType,
          bytes,
          sha256,
        })
        const image = SearchImageSchema.parse({
          localAssetId,
          uploadId,
          sha256,
          mimeType,
          size: bytes.byteLength,
        })
        imported.push({ ...image, appPath, thumbnailDataUrl: await this.options.thumbnail(mimeType, bytes) })
      }
      return imported.map((item) => ({
        localAssetId: item.localAssetId,
        uploadId: item.uploadId,
        sha256: item.sha256,
        mimeType: item.mimeType,
        size: item.size,
        thumbnailDataUrl: item.thumbnailDataUrl,
      }))
    } catch (error) {
      await Promise.all(createdPaths.map((appPath) => rm(appPath, { force: true })))
      throw error
    }
  }

  async delete(taskId: string, localAssetId: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/iu.test(localAssetId)) throw new Error('IMAGE_ASSET_ID_INVALID')
    await Promise.all(['jpg', 'png', 'webp'].map((extension) => (
      rm(join(this.options.assetRoot, taskId, `${localAssetId}.${extension}`), { force: true })
    )))
  }

  /**
   * 只删指定任务的素材目录。「清除本地数据」现在按登录账号收窄，
   * 不能再用 clearAll 把整个 task-assets 根目录连别的账号一起 rm 掉。
   */
  async clearTasks(taskIds: readonly string[]): Promise<void> {
    await Promise.all(taskIds
      .filter((taskId) => /^[0-9a-f-]{36}$/iu.test(taskId))
      .map((taskId) => rm(join(this.options.assetRoot, taskId), { recursive: true, force: true })))
  }

  async clearAll(): Promise<void> {
    await rm(this.options.assetRoot, { recursive: true, force: true })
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
