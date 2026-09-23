import sharp from 'sharp'
import { StorageProviderError, type ObjectStorageProvider, type ProviderExecutionContext } from '@aivoya/provider-sdk'

/**
 * 内容资产卡片用的缩略图。
 *
 * **为什么需要它**：内容资产页的卡片原先直接用原图——海报是生成出来的 PNG，单张约 1.3 MB，
 * 线上一页 12 张海报就是 16 MB；手册封面也是整张原图经 API 透传。卡片只有几百像素宽，
 * 下载的字节里九成以上是浪费，这是首屏慢的最大头。
 *
 * 做法是业内通用的「图片缩放代理」（Cloudinary、imgproxy、Next.js Image 都是这个模型）：
 *   - 按需把原图缩成 480px 宽的 WebP（海报约 30–60 KB）；
 *   - 结果按**源文件内容哈希**存进对象存储，同一张图只生成一次；
 *   - 接口地址带版本号，响应可以被浏览器永久缓存（immutable）。
 */

/**
 * 卡片最宽约 340 CSS 像素（桌面 4 列），按 1.5 倍屏取整到 480。
 * 更大的屏幕与放大查看走预览抽屉里的原图，不用缩略图。
 */
export const ASSET_THUMBNAIL_WIDTH = 480

/** WebP 质量。72 是照片类内容的常见取值：肉眼几乎看不出差别，体积约为 PNG 的 1/20–1/30。 */
const WEBP_QUALITY = 72

/** 渲染器版本。改了尺寸或编码参数就递增，旧缩略图自然失效，不会拿到参数过时的缓存。 */
const RENDERER_VERSION = 1

/**
 * 缩略图在对象存储里的键：由源文件的 sha256 决定，与资产 id 无关。
 * 同一张图被多个资产引用时只存一份；源文件变了（新版本），哈希跟着变，不会读到旧图。
 */
export function assetThumbnailObjectKey(sourceSha256: string): string {
  if (!/^[0-9a-f]{64}$/u.test(sourceSha256)) throw new Error('ASSET_THUMBNAIL_SOURCE_HASH_INVALID')
  return `thumbnails/v${RENDERER_VERSION}/w${ASSET_THUMBNAIL_WIDTH}/${sourceSha256}.webp`
}

export async function renderAssetThumbnail(source: Uint8Array): Promise<Uint8Array> {
  return renderWebp(source, ASSET_THUMBNAIL_WIDTH, WEBP_QUALITY)
}

/**
 * 把位图缩到指定宽度的 WebP。卡片缩略图与生成弹窗里的海报预览共用。
 * 调用方负责把 width 限定在白名单内——它直接决定 CPU 开销，不能让请求方任意指定。
 */
export async function renderWebp(source: Uint8Array, width: number, quality: number): Promise<Uint8Array> {
  const output = await sharp(source, { failOn: 'none' })
    // 按 EXIF 方向转正：手机拍的产品图不转会横着显示。
    .rotate()
    // 只缩不放：原图比目标宽度还窄时保持原尺寸，避免放大糊掉。
    .resize({ width, withoutEnlargement: true })
    .webp({ quality })
    .toBuffer()
  return new Uint8Array(output.buffer, output.byteOffset, output.byteLength)
}

/** 能出缩略图的源：只有位图。PDF、视频等由各自的封面图（generatedImageArtifact）代替。 */
export function isThumbnailableMimeType(mimeType: string | null | undefined): boolean {
  return typeof mimeType === 'string' && /^image\/(png|jpe?g|webp|gif|avif|tiff)$/iu.test(mimeType)
}

/**
 * 取缩略图：对象存储里有就直接读；没有就从原图生成、写回、再返回。
 *
 * 写回失败不影响这次返回——下次再生成一次而已，不能因为缓存层的问题让用户看不到图。
 * 其余存储错误（原图丢失、权限等）照常抛出，由调用方映射成 HTTP 错误。
 */
export async function loadOrRenderAssetThumbnail(
  storage: Pick<ObjectStorageProvider, 'getObject' | 'putObject'>,
  context: ProviderExecutionContext,
  source: Readonly<{ key: string; sha256: string }>,
): Promise<Uint8Array> {
  const thumbnailKey = assetThumbnailObjectKey(source.sha256)
  try {
    return await readAllBytes(await storage.getObject({ key: thumbnailKey }, context))
  } catch (error) {
    if (!(error instanceof StorageProviderError && error.code === 'STORAGE_NOT_FOUND')) throw error
  }
  const rendered = await renderAssetThumbnail(await readAllBytes(await storage.getObject({ key: source.key }, context)))
  await storage.putObject?.({ key: thumbnailKey, body: rendered, contentType: 'image/webp' }, context)
    .catch(() => undefined)
  return rendered
}

/** 把流读成一整块字节。缩略图的源最多几 MB，一次读完比流式处理简单可靠。 */
async function readAllBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.byteLength
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
