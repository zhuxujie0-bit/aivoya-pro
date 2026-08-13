import { describe, expect, it } from "vitest"

import { formatAttachmentSize, selectComposerAttachments } from "./attachment-selection"
import { MAX_ATTACHMENT_BYTES } from "@/lib/email/attachment-rules"

describe("Unibox attachment selection", () => {
  it("formats selected file sizes for compact composer chips", () => {
    expect(formatAttachmentSize(512)).toBe("512 B")
    expect(formatAttachmentSize(1_536)).toBe("1.5 KB")
    expect(formatAttachmentSize(2_621_440)).toBe("2.5 MB")
  })

  it("merges repeated picker actions and suppresses exact duplicates", () => {
    const first = file("quote.pdf", 10, "application/pdf", 1)
    const second = file("drawing.step", 20, "application/octet-stream", 2)

    const result = selectComposerAttachments([first], [first, second], "document")

    expect(result).toEqual({ files: [first, second], errorMessage: null })
  })

  it("keeps the previous selection when the picker family is wrong", () => {
    const current = [file("quote.pdf", 10, "application/pdf")]

    expect(selectComposerAttachments(current, [file("photo.png", 10, "image/png")], "document"))
      .toEqual({ files: current, errorMessage: "photo.png：不支持该文件格式。" })
    expect(selectComposerAttachments([], [file("quote.pdf", 10, "application/pdf")], "image").files)
      .toEqual([])
  })

  it("keeps the previous selection when count or total limits are exceeded", () => {
    const five = Array.from({ length: 5 }, (_, index) => file(`${index}.pdf`, 1, "application/pdf", index))
    const countResult = selectComposerAttachments(five, [file("six.pdf", 1, "application/pdf", 6)], "document")
    expect(countResult.files).toEqual(five)
    expect(countResult.errorMessage).toContain("5")

    const fourLarge = Array.from({ length: 4 }, (_, index) =>
      file(`${index}.step`, MAX_ATTACHMENT_BYTES, "application/octet-stream", index))
    const totalResult = selectComposerAttachments(
      fourLarge,
      [file("fifth.step", MAX_ATTACHMENT_BYTES + 1, "application/octet-stream", 5)],
      "document",
    )
    expect(totalResult.files).toEqual(fourLarge)
    expect(totalResult.errorMessage).toContain("250 MB")
  })
})

function file(name: string, size: number, type: string, lastModified = 1) {
  return { name, size, type, lastModified }
}
