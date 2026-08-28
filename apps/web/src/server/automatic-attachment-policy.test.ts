import { describe, expect, it } from "vitest"

import { decideAutomaticAttachments, type AutomaticAttachmentCandidate } from "./automatic-attachment-policy"

const asset = (overrides: Partial<AutomaticAttachmentCandidate> = {}): AutomaticAttachmentCandidate => ({
  id: "asset-image",
  source: "CONTENT_ASSET",
  productId: "product-a",
  kind: "IMAGE",
  filename: "product-a.png",
  mimeType: "image/png",
  size: 1024,
  sha256: "a".repeat(64),
  locale: null,
  status: "APPROVED",
  version: 1,
  updatedAt: "2026-08-28T00:00:00Z",
  ...overrides,
})

describe("automatic attachment policy", () => {
  it("selects exact-product image for a product introduction and never falls back across products", () => {
    const decision = decideAutomaticAttachments({
      productId: "product-a",
      customerText: "Could you introduce this product to me?",
      language: "en",
      candidates: [asset({ productId: "product-b", id: "wrong" }), asset()],
    })
    expect(decision.decision).toBe("ATTACHED")
    expect(decision.attachments.map((item) => item.id)).toEqual(["asset-image"])
  })

  it("selects an image for explicit multilingual image/photo intent", () => {
    for (const customerText of ["Please send me a photo.", "请发送产品图片。", "写真を見せてください。", "Por favor, envíame una imagen."]) {
      const decision = decideAutomaticAttachments({
        productId: "product-a",
        customerText,
        candidates: [asset()],
      })
      expect(decision.decision).toBe("ATTACHED")
      expect(decision.attachments.map((item) => item.id)).toEqual(["asset-image"])
      expect(decision.reasons).toContain("explicit_image_request")
    }
  })
  it("chooses matching-language PDF and one image when product material is requested", () => {
    const decision = decideAutomaticAttachments({
      productId: "product-a",
      customerText: "Please send an English brochure PDF and specifications.",
      language: "en",
      candidates: [
        asset(),
        asset({ id: "pdf-zh", kind: "DOCUMENT", filename: "zh.pdf", mimeType: "application/pdf", locale: "zh-CN" }),
        asset({ id: "pdf-en", kind: "DOCUMENT", filename: "en.pdf", mimeType: "application/pdf", locale: "en-US" }),
      ],
    })
    expect(decision.attachments.map((item) => item.id)).toEqual(["pdf-en", "asset-image"])
  })

  it("sends video only on explicit video intent", () => {
    const video = asset({ id: "video", kind: "VIDEO", filename: "demo.mp4", mimeType: "video/mp4" })
    expect(decideAutomaticAttachments({ productId: "product-a", customerText: "Tell me about it", candidates: [video] }).attachments).toEqual([])
    expect(decideAutomaticAttachments({ productId: "product-a", customerText: "Please send an installation video", candidates: [video] }).attachments).toEqual([video])
  })

  it("fails closed without product binding and on key commercial nodes", () => {
    expect(decideAutomaticAttachments({ productId: null, customerText: "send brochure", candidates: [asset()] }).decision).toBe("INSUFFICIENT_PRODUCT_BINDING")
    const quote = decideAutomaticAttachments({ productId: "product-a", customerText: "Send price and quotation PDF", candidates: [asset({ kind: "DOCUMENT", mimeType: "application/pdf", filename: "a.pdf" })] })
    expect(quote.decision).toBe("NO_MATCH")
    expect(quote.reasons).toContain("key_node_requires_human_review")
  })
})
