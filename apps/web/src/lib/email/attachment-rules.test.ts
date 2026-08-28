import { describe, expect, it } from "vitest"

import {
  MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  attachmentErrorMessage,
  attachmentKind,
  mergeAttachmentSelection,
  sanitizeAttachmentName,
  validateAttachmentSelection,
  type AttachmentDescriptor,
} from "./attachment-rules"

describe("email attachment rules", () => {
  it("accepts the approved document, CAD, archive, and image families", () => {
    const supported = [
      descriptor("quote.pdf", 10, "application/pdf"),
      descriptor("spec.docx", 10, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
      descriptor("parts.csv", 10, "text/csv"),
      descriptor("housing.step", 10, "application/octet-stream"),
      descriptor("drawing.dwg", 10, "application/octet-stream"),
      descriptor("bundle.zip", 10, "application/zip"),
      descriptor("photo.jpg", 10, "image/jpeg"),
      descriptor("render.webp", 10, "image/webp"),
      descriptor("scan.heic", 10, "image/heic"),
    ]

    for (const file of supported) expect(validateAttachmentSelection([file])).toBeNull()
    expect(attachmentKind(supported[0])).toBe("document")
    expect(attachmentKind(supported.at(-1)!)).toBe("image")
  })

  it("accepts all five files at the exact per-file and aggregate limits", () => {
    const files = Array.from({ length: 5 }, (_, index) =>
      descriptor(`drawing-${index}.step`, MAX_ATTACHMENT_BYTES, "application/octet-stream", index))

    expect(files.reduce((total, file) => total + file.size, 0)).toBe(MAX_TOTAL_ATTACHMENT_BYTES)
    expect(validateAttachmentSelection(files)).toBeNull()
  })

  it("reports count, file, aggregate, empty, unsupported, and MIME failures", () => {
    const sixFiles = Array.from({ length: 6 }, (_, index) => descriptor(`${index}.pdf`, 1, "application/pdf", index))
    expect(validateAttachmentSelection(sixFiles)).toEqual({ code: "too-many" })
    expect(validateAttachmentSelection([descriptor("large.pdf", MAX_ATTACHMENT_BYTES + 1, "application/pdf")]))
      .toEqual({ code: "file-too-large", fileName: "large.pdf" })

    const aggregateOverflow = Array.from({ length: 5 }, (_, index) =>
      descriptor(`${index}.pdf`, MAX_ATTACHMENT_BYTES + (index === 4 ? 1 : 0), "application/pdf", index))
    expect(validateAttachmentSelection(aggregateOverflow)).toEqual({ code: "total-too-large" })
    expect(validateAttachmentSelection([descriptor("empty.pdf", 0, "application/pdf")]))
      .toEqual({ code: "empty", fileName: "empty.pdf" })
    expect(validateAttachmentSelection([descriptor("installer.exe", 10, "application/octet-stream")]))
      .toEqual({ code: "unsupported-type", fileName: "installer.exe" })
    expect(validateAttachmentSelection([descriptor("photo.png", 10, "application/pdf")]))
      .toEqual({ code: "mime-mismatch", fileName: "photo.png" })
  })

  it("sanitizes untrusted filenames and removes path components", () => {
    expect(sanitizeAttachmentName("../../quote\u0000   final.pdf")).toBe("quote final.pdf")
    expect(sanitizeAttachmentName("C:\\private\\drawing.dwg")).toBe("drawing.dwg")
  })

  it("merges picker selections without duplicates and enforces picker kind", () => {
    const current = [descriptor("a.pdf", 10, "application/pdf", 42)]
    const duplicate = descriptor("a.pdf", 10, "application/pdf", 42)
    const added = descriptor("b.pdf", 20, "application/pdf", 43)

    expect(mergeAttachmentSelection(current, [duplicate, added], "document")).toEqual({
      files: [current[0], added],
      error: null,
    })
    expect(mergeAttachmentSelection([], [descriptor("photo.png", 10, "image/png")], "document").error)
      .toEqual({ code: "unsupported-type", fileName: "photo.png" })
    expect(mergeAttachmentSelection([], [descriptor("quote.pdf", 10, "application/pdf")], "image").error)
      .toEqual({ code: "unsupported-type", fileName: "quote.pdf" })
  })

  it("accepts matching real video attachments and rejects MIME spoofing", () => {
    expect(validateAttachmentSelection([descriptor("demo.mp4", 1024, "video/mp4")])).toBeNull()
    expect(attachmentKind(descriptor("installation.mov", 1024, "video/quicktime"))).toBe("video")
    expect(validateAttachmentSelection([descriptor("demo.mp4", 1024, "application/pdf")])).toEqual({ code: "mime-mismatch", fileName: "demo.mp4" })
  })

  it("provides stable Chinese validation copy", () => {
    expect(attachmentErrorMessage({ code: "too-many" })).toContain("5")
    expect(attachmentErrorMessage({ code: "file-too-large", fileName: "large.pdf" })).toContain("50 MB")
    expect(attachmentErrorMessage({ code: "total-too-large" })).toContain("250 MB")
  })
})

function descriptor(
  name: string,
  size: number,
  type: string,
  lastModified = 1,
): AttachmentDescriptor {
  return { name, size, type, lastModified }
}
