import { EventEmitter } from "node:events"
import { readdir, rm } from "node:fs/promises"
import type { IncomingMessage } from "node:http"
import { tmpdir } from "node:os"
import { Writable } from "node:stream"
import { afterEach, describe, expect, it, vi } from "vitest"

const { createWriteStreamMock } = vi.hoisted(() => ({
  createWriteStreamMock: vi.fn(),
}))

vi.mock("node:fs", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs")>()
  return {
    ...original,
    createWriteStream: createWriteStreamMock,
  }
})

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>()
  return {
    ...original,
    mkdtemp: (prefix: string) => original.mkdtemp(
      prefix.replace("aivoya-reply-", "aivoya-writer-failure-"),
    ),
  }
})

import {
  ConversationReplyMultipartError,
  stageConversationReplyMultipart,
} from "./conversation-reply-multipart"

describe("conversation reply multipart staging", () => {
  afterEach(() => {
    createWriteStreamMock.mockReset()
  })

  it("rejects and cleans staging promptly when the attachment writer fails", async () => {
    const before = await replyTemporaryDirectories()
    const request = partialMultipartRequest()
    const unhandled: unknown[] = []
    const captureUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on("unhandledRejection", captureUnhandled)
    createWriteStreamMock.mockImplementationOnce(() => new Writable({
      write(_chunk, _encoding, callback) {
        callback(Object.assign(new Error("ENOSPC at /private/staging/tenant-secret"), {
          code: "ENOSPC",
        }))
      },
    }))

    const staging = stageConversationReplyMultipart(request)
    const outcome = staging.then(
      () => ({ kind: "resolved" as const }),
      (error: unknown) => ({ kind: "rejected" as const, error }),
    )
    let timeout: ReturnType<typeof setTimeout> | undefined

    try {
      while (request.listenerCount("data") === 0) {
        await new Promise((resolve) => setImmediate(resolve))
      }
      request.emit("data", Buffer.from(
        "--writer-failure\r\n"
        + "Content-Disposition: form-data; name=\"attachments\"; filename=\"drawing.pdf\"\r\n"
        + "Content-Type: application/pdf\r\n\r\n"
        + "partial attachment",
      ))

      const result = await Promise.race([
        outcome,
        new Promise<{ kind: "timeout" }>((resolve) => {
          timeout = setTimeout(() => resolve({ kind: "timeout" }), 200)
        }),
      ])
      await new Promise((resolve) => setImmediate(resolve))

      expect(result).toMatchObject({
        kind: "rejected",
        error: {
          name: "ConversationReplyMultipartError",
          status: 400,
          safeMessage: "请求格式错误",
        },
      })
      expect(result.kind === "rejected" && result.error).toBeInstanceOf(ConversationReplyMultipartError)
      expect(JSON.stringify(result)).not.toContain("tenant-secret")
      expect(unhandled).toEqual([])
      expect(request.destroy).toHaveBeenCalledOnce()
      expect(await newReplyTemporaryDirectories(before)).toEqual([])
    } finally {
      if (timeout) clearTimeout(timeout)
      request.emit("aborted")
      await Promise.race([
        outcome,
        new Promise((resolve) => setTimeout(resolve, 200)),
      ])
      process.off("unhandledRejection", captureUnhandled)
      await removeReplyTemporaryDirectories(before)
    }
  })
})

function partialMultipartRequest(): IncomingMessage {
  const request = new EventEmitter() as IncomingMessage
  request.method = "POST"
  request.url = "/api/v1/conversations/conversation-1/reply"
  request.headers = {
    host: "aivoya.test",
    "content-type": "multipart/form-data; boundary=writer-failure",
  }
  request.destroy = vi.fn()
  return request
}

async function replyTemporaryDirectories(): Promise<Set<string>> {
  return new Set((await readdir(tmpdir())).filter((name) => name.startsWith("aivoya-writer-failure-")))
}

async function newReplyTemporaryDirectories(before: Set<string>): Promise<string[]> {
  return (await readdir(tmpdir()))
    .filter((name) => name.startsWith("aivoya-writer-failure-") && !before.has(name))
    .sort()
}

async function removeReplyTemporaryDirectories(before: Set<string>): Promise<void> {
  await Promise.all((await newReplyTemporaryDirectories(before)).map((name) =>
    rm(`${tmpdir()}/${name}`, { recursive: true, force: true })))
}
