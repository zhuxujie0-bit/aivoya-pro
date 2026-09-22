/**
 * 会话附件能不能在站内直接看，以及用什么方式看。
 *
 * 口径对齐内容资产库的预览抽屉（AssetPreviewDrawer 的 CanonicalPreview）：
 * 图片走 <img>、视频走 <video>、PDF 走 <iframe>，其余给下载入口。海报是图片、手册是 PDF，
 * 所以「至少和内容资产库里海报手册一样的格式」这条要求，由 image + pdf 两类共同覆盖。
 *
 * **必须按扩展名兜底**：会话附件的 mimeType 是可选字段（live-data.ts 里 mimeType 缺失就整个不带），
 * 入站邮件解析不出类型时尤其常见。只认 mimeType 会让一个正常的 .pdf 因为元数据缺失而退化成
 * 「无法预览」——用户看到的是产品不支持，实际只是我们没拿到那行头。
 *
 * 反过来，扩展名也不能凌驾于 mimeType：mimeType 是服务端实际发出的 Content-Type，
 * iframe/img 最终按它解释内容，所以它在时以它为准。
 */

type AttachmentPreviewKind = 'image' | 'video' | 'pdf' | 'unsupported'

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg'])
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'ogg', 'mov'])

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
}

export function attachmentPreviewKind(
  attachment: { name: string; mimeType?: string | undefined },
): AttachmentPreviewKind {
  const mimeType = attachment.mimeType?.trim().toLowerCase() ?? ''
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType === 'application/pdf') return 'pdf'
  // 有 mimeType 但不是上面三类（docx、xlsx、zip、CAD…）就是真的不能内联，不必再看扩展名。
  if (mimeType) return 'unsupported'

  const extension = extensionOf(attachment.name)
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (VIDEO_EXTENSIONS.has(extension)) return 'video'
  if (extension === 'pdf') return 'pdf'
  return 'unsupported'
}

/** 能站内看的都算可预览；不能的走下载，不让用户点了没反应。 */
export function canPreviewInline(attachment: { name: string; mimeType?: string | undefined }): boolean {
  return attachmentPreviewKind(attachment) !== 'unsupported'
}
