import { describe, expect, it } from 'vitest'

import { inspectObject } from './file-inspection.js'

const encoder = new TextEncoder()
const docxBytes = Buffer.from(
  'UEsDBBQAAAAIACSZ9lysbhJangAAANwAAAATABwAW0NvbnRlbnRfVHlwZXNdLnhtbFVUCQAD06RgatOkYGp1eAsAAQT1AQAABBQAAABdj7EOwjAQQ3+lyoraqxgYUNuFHRj4gVNybSOaS5QcBf6eBKQOjJbtZ7m7vQOl6uUWTr2aRcIRIOmZHKbGB+LsjD46lCzjBAH1HSeCfdseQHsWYqmlMNTQXVaK0RqqrhjljI56BU8fDRivHy4nm0xT1elXK8u9whAWq1GsZ1jZ/G3Wfhytpq1faCF6TSlZntzSbI5Dy7uCh6GD76nhA1BLAwQKAAAAAAAkmfZcAAAAAAAAAAAAAAAABQAcAHdvcmQvVVQJAAPTpGBq06RganV4CwABBPUBAAAEFAAAAFBLAwQUAAAACAAkmfZckxjdLw8AAAAVAAAAEQAcAHdvcmQvZG9jdW1lbnQueG1sVVQJAAPTpGBq06RganV4CwABBPUBAAAEFAAAALNJyU8uzU3NK7Gz0YczAVBLAQIeAxQAAAAIACSZ9lysbhJangAAANwAAAATABgAAAAAAAEAAACkgQAAAABbQ29udGVudF9UeXBlc10ueG1sVVQFAAPTpGBqdXgLAAEE9QEAAAQUAAAAUEsBAh4DCgAAAAAAJJn2XAAAAAAAAAAAAAAAAAUAGAAAAAAAAAAQAO1B6wAAAHdvcmQvVVQFAAPTpGBqdXgLAAEE9QEAAAQUAAAAUEsBAh4DFAAAAAgAJJn2XJMY3S8PAAAAFQAAABEAGAAAAAAAAQAAAKSBKgEAAHdvcmQvZG9jdW1lbnQueG1sVVQFAAPTpGBqdXgLAAEE9QEAAAQUAAAAUEsFBgAAAAADAAMA+wAAAIQBAAAAAA==',
  'base64',
)

function streamOf(bytes: Uint8Array, chunkSize = 7): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(offset, offset + chunkSize))
      offset += chunkSize
    },
  })
}

const fixtures = [
  { name: 'manual.pdf', mimeType: 'application/pdf', bytes: encoder.encode('%PDF-1.7\n1 0 obj\n') },
  { name: 'photo.png', mimeType: 'image/png', bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]) },
  { name: 'photo.jpg', mimeType: 'image/jpeg', bytes: Uint8Array.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]) },
  { name: 'image.webp', mimeType: 'image/webp', bytes: encoder.encode('RIFF\u0010\u0000\u0000\u0000WEBPVP8 ') },
  { name: 'clip.mp4', mimeType: 'video/mp4', bytes: Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115, 111, 109]) },
  { name: 'proposal.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docxBytes },
] as const

describe('inspectObject', () => {
  it.each(fixtures)('detects and hashes $mimeType without trusting the extension', async (fixture) => {
    await expect(inspectObject(streamOf(fixture.bytes), {
      maxBytes: 1_024,
      originalName: fixture.name,
      declaredMimeType: fixture.mimeType,
    })).resolves.toMatchObject({
      mimeType: fixture.mimeType,
      size: BigInt(fixture.bytes.length),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
  })

  it('rejects executables and extension or declared-type mismatches', async () => {
    const executable = Uint8Array.from([77, 90, 144, 0, 3, 0, 0, 0])
    await expect(inspectObject(streamOf(executable), {
      maxBytes: 1_024,
      originalName: 'malware.exe',
      declaredMimeType: 'application/octet-stream',
    })).rejects.toMatchObject({ code: 'FILE_TYPE_UNSUPPORTED' })

    await expect(inspectObject(streamOf(fixtures[0].bytes), {
      maxBytes: 1_024,
      originalName: 'fake.png',
      declaredMimeType: 'image/png',
    })).rejects.toMatchObject({ code: 'FILE_TYPE_MISMATCH' })
  })

  it('cancels the stream as soon as the configured maximum is exceeded', async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(33))
      },
      cancel() {
        cancelled = true
      },
    })

    await expect(inspectObject(stream, {
      maxBytes: 32,
      originalName: 'too-large.pdf',
      declaredMimeType: 'application/pdf',
    })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' })
    expect(cancelled).toBe(true)
  })
})
