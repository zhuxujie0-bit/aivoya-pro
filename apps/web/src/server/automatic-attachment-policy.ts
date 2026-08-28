import { validateAttachmentSelection } from "../lib/email/attachment-rules"

export const AUTOMATIC_ATTACHMENT_POLICY_VERSION = "automatic-attachment/v1"

export type AutomaticAssetKind = "IMAGE" | "DOCUMENT" | "VIDEO"

export interface AutomaticAttachmentCandidate {
  id: string
  source: "PRODUCT_FILE" | "CONTENT_ASSET" | "WORKFLOW_ARTIFACT" | "LEGACY_MEDIA"
  productId: string | null
  kind: AutomaticAssetKind
  filename: string
  mimeType: string
  size: number
  sha256: string | null
  locale: string | null
  status: "READY" | "APPROVED" | "UNASSOCIATED"
  version: number | string
  updatedAt: string
}

export interface AutomaticAttachmentDecision {
  version: typeof AUTOMATIC_ATTACHMENT_POLICY_VERSION
  decision: "ATTACHED" | "NO_MATCH" | "INSUFFICIENT_PRODUCT_BINDING" | "OVER_LIMIT"
  attachments: AutomaticAttachmentCandidate[]
  reasons: string[]
}

const VIDEO_REQUEST = /\b(video|demo|demonstration|installation|installing|walkthrough|footage)\b|视频|演示|安装/iu
const DOCUMENT_REQUEST = /\b(pdf|catalog(?:ue)?|brochure|datasheet|specification|specs|technical data|document|manual)\b|资料|目录|手册|规格|参数|说明书/iu
const IMAGE_REQUEST = /\b(image|images|photo|photos|picture|pictures|photograph|photographs|visual|render|snapshot)\b|图片|照片|图像|相片|图片|画像|写真|이미지|사진|imagen|imágenes|foto|fotos|fotografía|fotografías|imagem|imagens|photographie|bild|bilder|изображение|изображения|фото|immagine|immagini|صورة|صور/iu
const INTRODUCTION_REQUEST = /\b(introduce|introduction|tell me about|show me|product information)\b|介绍|了解产品|产品信息/iu
const KEY_NODE = /\b(price|pricing|quotation|quote|contract|complaint|legal|invoice|payment|discount)\b|价格|报价|合同|投诉|法律|发票|付款|折扣/iu

/**
 * Deterministic and fail-closed: exact product association is mandatory, key commercial nodes get
 * no automatic files, and an unrelated product is never used as a fallback.
 */
export function decideAutomaticAttachments(input: {
  productId: string | null
  customerText: string
  language?: string | null
  candidates: readonly AutomaticAttachmentCandidate[]
}): AutomaticAttachmentDecision {
  if (!input.productId) return decision("INSUFFICIENT_PRODUCT_BINDING", [], ["campaign_product_missing"])
  if (KEY_NODE.test(input.customerText)) return decision("NO_MATCH", [], ["key_node_requires_human_review"])

  const requestedVideo = VIDEO_REQUEST.test(input.customerText)
  const requestedDocument = DOCUMENT_REQUEST.test(input.customerText)
  const requestedImage = IMAGE_REQUEST.test(input.customerText)
  const requestedIntroduction = INTRODUCTION_REQUEST.test(input.customerText)
  const locale = preferredLocale(input.language)
  const eligible = input.candidates
    .filter((candidate) => candidate.productId === input.productId)
    .filter((candidate) => candidate.status === "READY" || candidate.status === "APPROVED")
    .filter((candidate) => Boolean(candidate.sha256))
    .sort((left, right) => compareCandidates(left, right, locale))

  const selected: AutomaticAttachmentCandidate[] = []
  if (requestedVideo) pushFirst(selected, eligible, "VIDEO")
  if (requestedDocument) {
    pushFirst(selected, eligible, "DOCUMENT", locale)
    pushFirst(selected, eligible, "IMAGE")
  } else if (requestedIntroduction || requestedImage) {
    pushFirst(selected, eligible, "IMAGE")
  }

  if (!selected.length) {
    return decision("NO_MATCH", [], [requestedVideo ? "requested_video_unavailable" : requestedDocument ? "requested_document_unavailable" : (requestedIntroduction || requestedImage) ? "product_image_unavailable" : "intent_does_not_require_attachment"])
  }
  const validation = validateAttachmentSelection(selected.map((item) => ({ name: item.filename, size: item.size, type: item.mimeType })))
  if (validation) return decision("OVER_LIMIT", [], [`attachment_policy:${validation.code}`])
  return decision("ATTACHED", selected, [
    `exact_product:${input.productId}`,
    ...(requestedVideo ? ["explicit_video_request"] : []),
    ...(requestedDocument ? ["explicit_document_request"] : []),
    ...(requestedImage ? ["explicit_image_request"] : []),
    ...(requestedIntroduction ? ["explicit_product_introduction_request"] : []),
  ])
}

function preferredLocale(language: string | null | undefined): string | null {
  const value = (language ?? "").toLowerCase()
  if (value.startsWith("zh") || value.includes("chinese") || value.includes("中文")) return "zh-CN"
  if (value.startsWith("en") || value.includes("english")) return "en-US"
  return null
}

function pushFirst(
  selected: AutomaticAttachmentCandidate[],
  candidates: readonly AutomaticAttachmentCandidate[],
  kind: AutomaticAssetKind,
  locale?: string | null,
): void {
  const candidate = candidates.find((item) => item.kind === kind && (!locale || !item.locale || item.locale === locale))
    ?? candidates.find((item) => item.kind === kind)
  if (candidate && !selected.some((item) => item.id === candidate.id)) selected.push(candidate)
}

function compareCandidates(left: AutomaticAttachmentCandidate, right: AutomaticAttachmentCandidate, locale: string | null): number {
  const leftLocale = locale && left.locale === locale ? 1 : 0
  const rightLocale = locale && right.locale === locale ? 1 : 0
  if (leftLocale !== rightLocale) return rightLocale - leftLocale
  const leftStatus = left.status === "APPROVED" ? 1 : 0
  const rightStatus = right.status === "APPROVED" ? 1 : 0
  if (leftStatus !== rightStatus) return rightStatus - leftStatus
  const updated = right.updatedAt.localeCompare(left.updatedAt)
  return updated || left.id.localeCompare(right.id)
}

function decision(
  state: AutomaticAttachmentDecision["decision"],
  attachments: AutomaticAttachmentCandidate[],
  reasons: string[],
): AutomaticAttachmentDecision {
  return { version: AUTOMATIC_ATTACHMENT_POLICY_VERSION, decision: state, attachments, reasons }
}
