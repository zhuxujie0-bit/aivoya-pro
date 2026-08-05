import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, relative, resolve, sep, win32 } from "node:path"

import { sanitizeAttachmentName } from "../lib/email/attachment-rules"

export interface WhatsAppAttachmentStore {
  save(input: { fileName: string; bytes: Uint8Array }): Promise<{ storagePath: string }>
  read(storagePath: string): Promise<Buffer | null>
  remove(storagePath: string): Promise<void>
}

/** The store itself is channel-agnostic; the WhatsApp name is kept for compatibility. */
export type AttachmentStore = WhatsAppAttachmentStore

export function defaultWhatsAppAttachmentRoot(env: Record<string, string | undefined>): string {
  return env.WHATSAPP_ATTACHMENT_ROOT?.trim() || resolve(".whatsapp-sessions", "attachments")
}

export function defaultLinkedInAttachmentRoot(env: Record<string, string | undefined>): string {
  return env.LINKEDIN_ATTACHMENT_ROOT?.trim() || resolve(".linkedin-attachments")
}

export function createFileSystemWhatsAppAttachmentStore(root: string): WhatsAppAttachmentStore {
  if (!root.trim()) throw new Error("WhatsApp attachment root is required")
  const resolvedRoot = resolve(root)

  function resolveStoragePath(storagePath: string): string {
    const normalized = storagePath.trim()
    if (!normalized) throw new Error("Attachment storage path is required")
    if (isAbsolute(normalized) || win32.isAbsolute(normalized)) {
      throw new Error("Attachment storage path must be relative")
    }
    const path = resolve(resolvedRoot, normalized.replaceAll("\\", "/"))
    const fromRoot = relative(resolvedRoot, path)
    const firstSegment = fromRoot.split(sep)[0]
    if (isAbsolute(fromRoot) || firstSegment === ".." || fromRoot === "") {
      throw new Error("Attachment storage path escapes the attachment root")
    }
    return path
  }

  return {
    async save(input) {
      const storagePath = `${randomUUID()}/${sanitizeAttachmentName(input.fileName)}`
      const path = resolveStoragePath(storagePath)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, input.bytes)
      return { storagePath }
    },
    async read(storagePath) {
      const path = resolveStoragePath(storagePath)
      try {
        return await readFile(path)
      } catch {
        return null
      }
    },
    async remove(storagePath) {
      await rm(resolveStoragePath(storagePath), { force: true })
    },
  }
}
