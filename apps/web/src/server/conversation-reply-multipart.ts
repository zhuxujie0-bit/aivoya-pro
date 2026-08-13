import { createWriteStream } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import type { IncomingMessage } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pipeline } from "node:stream/promises"
import busboy from "busboy"

import {
  attachmentErrorMessage,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_TOTAL_ATTACHMENT_BYTES,
  sanitizeAttachmentName,
  validateAttachmentSelection,
  type AttachmentValidationError,
} from "../lib/email/attachment-rules"

const MAX_PAYLOAD_BYTES = 1024 * 1024

export interface StagedConversationReplyAttachment {
  filename: string
  contentType: string
  size: number
  path: string
}

export interface StagedConversationReply {
  payload: string
  attachments: StagedConversationReplyAttachment[]
  cleanup(): Promise<void>
}

export class ConversationReplyMultipartError extends Error {
  readonly status: number
  readonly safeMessage: string

  constructor(status: number, safeMessage: string) {
    super(safeMessage)
    this.name = "ConversationReplyMultipartError"
    this.status = status
    this.safeMessage = safeMessage
  }
}

const stagedReplies = new WeakMap<Request, StagedConversationReply>()

export async function stageConversationReplyMultipart(
  request: IncomingMessage,
): Promise<StagedConversationReply> {
  const directory = await mkdtemp(join(tmpdir(), "aivoya-reply-"))
  let cleaned = false
  const cleanup = async () => {
    if (cleaned) return
    cleaned = true
    await rm(directory, { recursive: true, force: true })
  }
  try {
    const parsed = await parseMultipart(request, directory)
    const validationError = validateAttachmentSelection(parsed.attachments.map((attachment) => ({
      name: attachment.filename,
      size: attachment.size,
      type: attachment.contentType,
    })))
    if (validationError) throw multipartValidationError(validationError)
    return { ...parsed, cleanup }
  } catch (error) {
    await cleanup()
    throw normalizeMultipartError(error)
  }
}

export function registerStagedConversationReply(
  request: Request,
  staged: StagedConversationReply,
): void {
  stagedReplies.set(request, staged)
}

export function stagedConversationReply(
  request: Request,
): StagedConversationReply | undefined {
  return stagedReplies.get(request)
}

export async function cleanupStagedConversationReply(request: Request): Promise<void> {
  const staged = stagedReplies.get(request)
  stagedReplies.delete(request)
  await staged?.cleanup()
}

function parseMultipart(
  request: IncomingMessage,
  directory: string,
): Promise<Omit<StagedConversationReply, "cleanup">> {
  return new Promise((resolve, reject) => {
    let parser: ReturnType<typeof busboy>
    try {
      parser = busboy({
        headers: request.headers,
        limits: {
          fieldSize: MAX_PAYLOAD_BYTES,
          fields: 1,
          files: MAX_ATTACHMENT_COUNT + 1,
          fileSize: MAX_ATTACHMENT_BYTES + 1,
          parts: MAX_ATTACHMENT_COUNT + 2,
        },
      })
    } catch {
      reject(new ConversationReplyMultipartError(400, "请求格式错误"))
      return
    }
    const attachments: Array<StagedConversationReplyAttachment & { index: number }> = []
    const writes: Promise<void>[] = []
    const fileStreams = new Set<{ destroy(error?: Error): void }>()
    const outputStreams = new Set<{ destroy(error?: Error): void }>()
    let payload = ""
    let fileCount = 0
    let totalSize = 0
    let finished = false

    const removeRequestListeners = () => {
      request.off("data", onRequestData)
      request.off("end", onRequestEnd)
      request.off("error", onRequestError)
      request.off("aborted", onRequestAborted)
    }
    const fail = (error: unknown) => {
      if (finished) return
      finished = true
      removeRequestListeners()
      for (const stream of fileStreams) stream.destroy()
      for (const stream of outputStreams) stream.destroy()
      parser.destroy()
      request.destroy()
      const normalized = normalizeMultipartError(error)
      void Promise.allSettled(writes).then(() => reject(normalized))
    }
    const onRequestData = (chunk: Buffer | string) => {
      if (!parser.write(chunk)) request.pause?.()
    }
    const onRequestEnd = () => parser.end()
    const onRequestError = () => fail(new ConversationReplyMultipartError(400, "请求格式错误"))
    const onRequestAborted = () => fail(new ConversationReplyMultipartError(400, "请求格式错误"))

    parser.on("field", (name, value, info) => {
      if (info.valueTruncated) {
        fail(new ConversationReplyMultipartError(413, "上传内容过大，请减少附件后重试。"))
        return
      }
      if (name === "payload") payload = value
    })
    parser.on("file", (name, stream, info) => {
      fileStreams.add(stream)
      stream.once("close", () => fileStreams.delete(stream))
      if (name !== "attachments") {
        stream.resume()
        return
      }
      fileCount += 1
      if (fileCount > MAX_ATTACHMENT_COUNT) {
        stream.resume()
        fail(multipartValidationError({ code: "too-many" }))
        return
      }
      const filename = sanitizeAttachmentName(info.filename)
      const contentType = info.mimeType || "application/octet-stream"
      const descriptorError = validateAttachmentSelection([{
        name: filename,
        size: 1,
        type: contentType,
      }])
      if (descriptorError) {
        stream.resume()
        fail(multipartValidationError(descriptorError))
        return
      }
      const index = fileCount - 1
      const path = join(directory, `${index}.upload`)
      let size = 0
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length
        totalSize += chunk.length
        if (totalSize > MAX_TOTAL_ATTACHMENT_BYTES) {
          fail(multipartValidationError({ code: "total-too-large" }))
        } else if (size > MAX_ATTACHMENT_BYTES) {
          fail(multipartValidationError({ code: "file-too-large", fileName: filename }))
        }
      })
      const output = createWriteStream(path, { flags: "wx" })
      outputStreams.add(output)
      output.once("close", () => outputStreams.delete(output))
      const write = pipeline(stream, output).then(() => {
        attachments.push({ index, filename, contentType, size, path })
      })
      writes.push(write)
      void write.catch((error: unknown) => fail(error))
    })
    parser.on("filesLimit", () => fail(multipartValidationError({ code: "too-many" })))
    parser.on("partsLimit", () => fail(multipartValidationError({ code: "too-many" })))
    parser.on("error", () => fail(new ConversationReplyMultipartError(400, "请求格式错误")))
    parser.on("drain", () => request.resume?.())
    parser.on("close", () => {
      if (finished) return
      finished = true
      removeRequestListeners()
      void Promise.all(writes).then(() => {
        resolve({
          payload,
          attachments: attachments
            .sort((left, right) => left.index - right.index)
            .map((attachment) => ({
              filename: attachment.filename,
              contentType: attachment.contentType,
              size: attachment.size,
              path: attachment.path,
            })),
        })
      }, () => reject(new ConversationReplyMultipartError(400, "请求格式错误")))
    })
    request.on("data", onRequestData)
    request.on("end", onRequestEnd)
    request.on("error", onRequestError)
    request.on("aborted", onRequestAborted)
  })
}

function multipartValidationError(error: AttachmentValidationError): ConversationReplyMultipartError {
  const status = error.code === "unsupported-type" || error.code === "mime-mismatch"
    ? 415
    : error.code === "empty"
      ? 400
      : 413
  return new ConversationReplyMultipartError(status, attachmentErrorMessage(error))
}

function normalizeMultipartError(error: unknown): ConversationReplyMultipartError {
  return error instanceof ConversationReplyMultipartError
    ? error
    : new ConversationReplyMultipartError(400, "请求格式错误")
}
