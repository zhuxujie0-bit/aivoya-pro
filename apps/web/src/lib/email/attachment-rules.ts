export const MAX_ATTACHMENT_COUNT = 5
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024
export const MAX_TOTAL_ATTACHMENT_BYTES = 250 * 1024 * 1024

export type AttachmentKind = "document" | "image" | "video"

export interface AttachmentDescriptor {
  name: string
  size: number
  type: string
  lastModified?: number
}

export type AttachmentValidationErrorCode =
  | "too-many"
  | "empty"
  | "file-too-large"
  | "total-too-large"
  | "unsupported-type"
  | "mime-mismatch"

export interface AttachmentValidationError {
  code: AttachmentValidationErrorCode
  fileName?: string
}

const DOCUMENT_EXTENSIONS = new Set([
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp",
  "txt", "rtf", "csv", "dwg", "dxf", "step", "stp", "iges", "igs", "stl",
  "obj", "3mf", "zip",
])
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "tif", "tiff"])
const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "webm"])
const CAD_EXTENSIONS = new Set(["dwg", "dxf", "step", "stp", "iges", "igs", "stl", "obj", "3mf"])
const TEXT_EXTENSIONS = new Set(["txt", "rtf", "csv"])

export function sanitizeAttachmentName(value: string): string {
  const basename = value.split(/[\\/]/).at(-1) ?? ""
  const cleaned = basename
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0)
      return code > 31 && code !== 127
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
  if (cleaned.length <= 180) return cleaned || "attachment"

  const dot = cleaned.lastIndexOf(".")
  const extension = dot > 0 ? cleaned.slice(dot) : ""
  return `${cleaned.slice(0, Math.max(1, 180 - extension.length))}${extension}`
}

export function attachmentKind(value: Pick<AttachmentDescriptor, "name" | "type">): AttachmentKind | null {
  const extension = fileExtension(value.name)
  if (IMAGE_EXTENSIONS.has(extension)) return "image"
  if (VIDEO_EXTENSIONS.has(extension)) return "video"
  if (DOCUMENT_EXTENSIONS.has(extension)) return "document"
  return null
}

export function validateAttachmentSelection(
  files: readonly AttachmentDescriptor[],
): AttachmentValidationError | null {
  if (files.length > MAX_ATTACHMENT_COUNT) return { code: "too-many" }

  const total = files.reduce((sum, file) => sum + Math.max(0, file.size), 0)
  if (total > MAX_TOTAL_ATTACHMENT_BYTES) return { code: "total-too-large" }

  for (const file of files) {
    const fileName = sanitizeAttachmentName(file.name)
    if (file.size <= 0) return { code: "empty", fileName }
    if (file.size > MAX_ATTACHMENT_BYTES) return { code: "file-too-large", fileName }
    if (!attachmentKind(file)) return { code: "unsupported-type", fileName }
    if (!mimeMatches(file)) return { code: "mime-mismatch", fileName }
  }
  return null
}

export function mergeAttachmentSelection<T extends AttachmentDescriptor>(
  current: readonly T[],
  incoming: readonly T[],
  expectedKind: AttachmentKind,
): { files: T[]; error: AttachmentValidationError | null } {
  for (const file of incoming) {
    if (attachmentKind(file) !== expectedKind) {
      return {
        files: [...current],
        error: { code: "unsupported-type", fileName: sanitizeAttachmentName(file.name) },
      }
    }
  }

  const keys = new Set(current.map(attachmentIdentity))
  const merged = [...current]
  for (const file of incoming) {
    const key = attachmentIdentity(file)
    if (keys.has(key)) continue
    keys.add(key)
    merged.push(file)
  }
  const error = validateAttachmentSelection(merged)
  return error ? { files: [...current], error } : { files: merged, error: null }
}

export function attachmentErrorMessage(error: AttachmentValidationError): string {
  const prefix = error.fileName ? `${error.fileName}：` : ""
  switch (error.code) {
    case "too-many": return "最多只能添加 5 个文件。"
    case "empty": return `${prefix}不能发送空文件。`
    case "file-too-large": return `${prefix}单个文件不能超过 50 MB。`
    case "total-too-large": return "附件总大小不能超过 250 MB。"
    case "unsupported-type": return `${prefix}不支持该文件格式。`
    case "mime-mismatch": return `${prefix}文件类型与扩展名不匹配。`
  }
}

function fileExtension(value: string): string {
  const name = sanitizeAttachmentName(value)
  const dot = name.lastIndexOf(".")
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ""
}

function attachmentIdentity(value: AttachmentDescriptor): string {
  return `${sanitizeAttachmentName(value.name).toLowerCase()}\u0000${value.size}\u0000${value.lastModified ?? 0}`
}

function mimeMatches(file: AttachmentDescriptor): boolean {
  const mime = file.type.trim().toLowerCase()
  if (!mime) return true
  const extension = fileExtension(file.name)
  if (IMAGE_EXTENSIONS.has(extension)) return mime.startsWith("image/")
  if (VIDEO_EXTENSIONS.has(extension)) return mime.startsWith("video/")
  if (CAD_EXTENSIONS.has(extension) || extension === "zip") {
    return mime === "application/octet-stream" || mime.startsWith("application/") || mime.startsWith("model/")
  }
  if (extension === "pdf") return mime === "application/pdf"
  if (TEXT_EXTENSIONS.has(extension)) return mime.startsWith("text/") || mime.startsWith("application/")
  return mime.startsWith("application/")
}
