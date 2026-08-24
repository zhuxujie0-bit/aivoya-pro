// ── Product Anchor（产品锚点）：图生图的产品外观唯一真源 ─────────────────────
//
// 问题：B2B 工业零部件海报/产品图必须是「这个零件」，而不是「这类零件」。
// 纯文生图时，模型会画出类目里最典型的通用件（任意齿轮、任意锁扣），
// 齿数、倒角、表面处理全部虚构——对工业买家而言等于假货。
//
// 方案（集中在本文件，单一事实源）：
//   1. INDUSTRIAL_PRESERVE_CLAUSE — 注入每个带参考图的 edit 调用，锁定产品本体，
//      禁止模型编造结构 / 认证 / 文字 / 通用替代件。措辞为 B2B 工业零部件重写，
//      不复用 AIVO 的电商版子句。
//   2. resolveAnchorImage() — 解析锚点图：优先用户上传的参考图（data URL 或裸
//      base64），其次 mock 产品的本地封面图（public/product-<id>.png），否则无锚点。
//      校验失败返回错误原因，由调用方转成 400（先校验后生成）。

import { readFileSync } from "node:fs"
import path from "node:path"

/**
 * 工业零部件外观锁定子句（中英双语）。注入每个携带锚点图的 /v1/images/edits
 * prompt。两半结构：
 *   锁定 PRESERVE — 几何轮廓、尺寸比例、材质与表面处理、颜色、原有标识与文字位置；
 *   禁止 FORBID   — 编造新零件结构、虚构认证标志、篡改产品原有文字、换成同类通用件。
 */
export const INDUSTRIAL_PRESERVE_CLAUSE =
  "产品外观锁定（最高优先级）：参考图就是产品本体的唯一真源，画面中的产品必须与参考图为同一个零件，而不是同类相似件。" +
  "必须原样保留、零改动：产品的几何轮廓与外形线条、各部位尺寸比例、材质与表面处理（如金属拉丝、镀层、阳极氧化、注塑哑光）、" +
  "产品本体颜色，以及产品上原有标识、刻字、丝印文字的内容与所在位置。" +
  "严格禁止：编造参考图中不存在的零件结构、孔位、齿形或配件；虚构任何认证标志、合格标识或奖项徽章；" +
  "篡改、遮盖或重排产品原有的文字与标识；把产品替换成同类目的通用标准件。" +
  "参考图中看不清的细节保持留白，不得自行脑补文字、数字或图形。只允许改变背景、布光、机位、场景与海报排版——产品本体不允许改变。" +
  " PRODUCT APPEARANCE LOCK (highest priority): the reference image is the single source of truth for the product itself — " +
  "the rendered part must be the exact same component, not a category look-alike. " +
  "PRESERVE EXACTLY, with zero alteration: the part's geometric silhouette and outlines, the dimensional proportions of every feature, " +
  "the material and surface finish (e.g. brushed metal, plating, anodizing, matte injection-moulded plastic), the product's own colors, " +
  "and the content and placement of any existing markings, engravings or printed text on the part. " +
  "STRICTLY FORBIDDEN: inventing part structures, holes, tooth profiles or accessories that are not in the reference; " +
  "fabricating any certification mark, compliance badge or award seal; altering, covering or rearranging the product's original text or markings; " +
  "swapping the part for a generic off-the-shelf equivalent from the same category. " +
  "Leave illegible details neutral instead of fabricating text, numbers or graphics. " +
  "Only the background, lighting, camera angle, staging and poster layout may change — the product itself must not."

/** 解析成功的锚点图。 */
export interface AnchorImage {
  bytes: Buffer
  mimeType: string
  source: "reference" | "mock"
}

export type AnchorResolution =
  | { kind: "image"; image: AnchorImage }
  | { kind: "none" }
  | { kind: "error"; reason: string }

/** 参考图解码后的大小上限（4MB）。超出即 400，不进入任何付费生成路径。 */
export const REFERENCE_IMAGE_MAX_BYTES = 4 * 1024 * 1024

// mock 产品在 public/ 下的封面图，可作为演示路径的锚点（图生图）真源。
const MOCK_ANCHOR_PRODUCT_IDS = new Set(["gear", "buckle", "busbar", "mold"])

/**
 * 解析锚点图。优先级：用户上传的 referenceImageBase64 → mock 产品封面 → 无锚点。
 * 永不抛异常：文件缺失按无锚点处理，参考图非法返回 error（调用方转 400）。
 */
export function resolveAnchorImage(input: {
  referenceImageBase64?: string | null
  productId?: string | null
  publicDir: string
}): AnchorResolution {
  const reference = typeof input.referenceImageBase64 === "string" ? input.referenceImageBase64.trim() : ""
  if (reference) {
    const decoded = decodeReferenceImage(reference)
    if ("reason" in decoded) return { kind: "error", reason: decoded.reason }
    return { kind: "image", image: { ...decoded, source: "reference" } }
  }

  const productId = typeof input.productId === "string" ? input.productId.trim() : ""
  if (productId && MOCK_ANCHOR_PRODUCT_IDS.has(productId)) {
    // 只读 publicDir 下的固定文件名（product-<id>.png），id 来自白名单，无路径注入面。
    try {
      const bytes = readFileSync(path.join(input.publicDir, `product-${productId}.png`))
      if (bytes.length > 0) {
        return { kind: "image", image: { bytes, mimeType: "image/png", source: "mock" } }
      }
    } catch {
      // 封面缺失：按无锚点继续走文生图，不阻断生成。
    }
  }
  return { kind: "none" }
}

/**
 * 仅校验参考图字符串（不解码给调用方使用），返回错误原因或 null。
 * 供 handleCreateJob 在进入任何生成路径之前做「先校验后 400」。
 */
export function validateReferenceImage(value: string): string | null {
  const decoded = decodeReferenceImage(value.trim())
  return "reason" in decoded ? decoded.reason : null
}

type DecodeResult = { bytes: Buffer; mimeType: string } | { reason: string }

const DATA_URL_PATTERN = /^data:([^;,]*)(;base64)?,(.*)$/s
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

/** 解 data URL 或裸 base64 → {bytes, mimeType}，并做大小 / 类型 / 格式校验。 */
function decodeReferenceImage(value: string): DecodeResult {
  let mimeType = ""
  let base64 = value

  const dataUrl = value.match(DATA_URL_PATTERN)
  if (dataUrl) {
    mimeType = dataUrl[1] ?? ""
    base64 = dataUrl[3] ?? ""
    if (!dataUrl[2]) return { reason: "参考图 data URL 必须是 base64 编码" }
    if (!mimeType.startsWith("image/")) return { reason: "参考图不是图片类型" }
  }

  const cleaned = base64.replace(/\s+/g, "")
  if (!cleaned || !BASE64_PATTERN.test(cleaned) || cleaned.length % 4 !== 0) {
    return { reason: "参考图不是合法的 base64" }
  }
  const bytes = Buffer.from(cleaned, "base64")
  if (bytes.length === 0) return { reason: "参考图为空" }
  if (bytes.length > REFERENCE_IMAGE_MAX_BYTES) return { reason: "参考图超过 4MB 上限" }

  if (!mimeType) {
    // 裸 base64 没有声明类型：嗅探魔数，认不出的一律拒绝，绝不猜成图片放行。
    const sniffed = sniffImageMimeType(bytes)
    if (!sniffed) return { reason: "无法识别参考图的图片格式" }
    mimeType = sniffed
  }
  return { bytes, mimeType }
}

function sniffImageMimeType(bytes: Buffer): string | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png"
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp"
  if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "image/gif"
  return null
}
