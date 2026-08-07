import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { createFileSystemWhatsAppAttachmentStore } from "./attachment-storage"

describe("filesystem WhatsApp attachment store", () => {
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  })

  it("saves, reads, and removes attachment bytes inside the root", async () => {
    const store = await fixture()
    const bytes = Buffer.from("fake-image-bytes")

    const saved = await store.save({ fileName: "drawing.jpg", bytes })

    expect(saved.storagePath).toMatch(/^[0-9a-f-]{36}\/drawing\.jpg$/)
    const stored = await store.read(saved.storagePath)
    expect(stored?.equals(bytes)).toBe(true)

    await store.remove(saved.storagePath)
    await expect(store.read(saved.storagePath)).resolves.toBeNull()
  })

  it("sanitizes provider filenames and never escapes the root", async () => {
    const store = await fixture()
    const saved = await store.save({ fileName: "../../etc/passwd", bytes: Buffer.from("x") })
    expect(saved.storagePath).toMatch(/^[0-9a-f-]{36}\/passwd$/)
    await expect(store.read("../outside")).rejects.toThrow("escapes")
    await expect(store.read("/absolute/path")).rejects.toThrow("relative")
    await expect(store.read("missing/file.bin")).resolves.toBeNull()
  })

  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), "aivoya-attachment-store-"))
    roots.push(root)
    return createFileSystemWhatsAppAttachmentStore(root)
  }
})
