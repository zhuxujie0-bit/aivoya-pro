import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createCodexCliImageGenerator,
  createOpenAiImageGenerator,
} from './image-port.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('OpenAI images API generator', () => {
  it('posts to the configured generations endpoint and writes base64 image bytes', async () => {
    vi.stubEnv('OPENAI_IMAGE_API_KEY', 'image-key-for-test')
    vi.stubEnv('OPENAI_IMAGE_BASE_URL', 'https://images.example.test///')
    vi.stubEnv('OPENAI_IMAGE_MODEL', 'image-model-for-test')
    const imageBytes = Buffer.from('fake-png-from-openai')
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: imageBytes.toString('base64') }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const directory = await mkdtemp(join(tmpdir(), 'aivoya-openai-image-test-'))
    try {
      const outputPath = join(directory, 'nested', 'frame.png')
      const result = await createOpenAiImageGenerator({ timeoutMs: 1_000 }).generate({
        prompt: 'Use this exact test prompt.',
        outputPath,
        orientation: 'landscape',
      })

      expect(fetchMock).toHaveBeenCalledOnce()
      const [url, init] = fetchMock.mock.calls[0]!
      expect(url).toBe('https://images.example.test/v1/images/generations')
      expect(init?.method).toBe('POST')
      expect(init?.headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: 'Bearer image-key-for-test',
      })
      expect(JSON.parse(String(init?.body))).toEqual({
        model: 'image-model-for-test',
        prompt: 'Use this exact test prompt.',
        n: 1,
        size: '1536x1024',
      })
      expect(await readFile(outputPath)).toEqual(imageBytes)
      expect(result).toEqual({
        outputPath,
        bytes: imageBytes.byteLength,
        generator: 'openai-images',
      })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('posts reference images as multipart image fields to the edits endpoint', async () => {
    vi.stubEnv('OPENAI_IMAGE_API_KEY', 'image-key-for-test')
    vi.stubEnv('OPENAI_IMAGE_BASE_URL', 'https://images.example.test///')
    vi.stubEnv('OPENAI_IMAGE_MODEL', 'gpt-image-1')
    const imageBytes = Buffer.from('edited-png-from-openai')
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: imageBytes.toString('base64') }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const directory = await mkdtemp(join(tmpdir(), 'aivoya-openai-image-edit-test-'))
    try {
      const firstReferencePath = join(directory, 'product-front.png')
      const secondReferencePath = join(directory, 'product-detail.webp')
      const firstReferenceBytes = Buffer.from('first-product-reference')
      const secondReferenceBytes = Buffer.from('second-product-reference')
      await writeFile(firstReferencePath, firstReferenceBytes)
      await writeFile(secondReferencePath, secondReferenceBytes)
      const outputPath = join(directory, 'nested', 'frame.png')

      await createOpenAiImageGenerator({ timeoutMs: 1_000 }).generate({
        prompt: 'Keep the referenced product visible in the first frame.',
        outputPath,
        referenceImagePaths: [firstReferencePath, secondReferencePath],
        orientation: 'landscape',
      })

      expect(fetchMock).toHaveBeenCalledOnce()
      const [url, init] = fetchMock.mock.calls[0]!
      expect(url).toBe('https://images.example.test/v1/images/edits')
      expect(init?.method).toBe('POST')
      expect(init?.headers).toEqual({ Authorization: 'Bearer image-key-for-test' })
      expect(init?.body).toBeInstanceOf(FormData)
      const form = init?.body as FormData
      expect(form.get('model')).toBe('gpt-image-1')
      expect(form.get('prompt')).toBe('Keep the referenced product visible in the first frame.')
      expect(form.get('n')).toBe('1')
      expect(form.get('size')).toBe('1536x1024')
      const referenceFiles = form.getAll('image[]')
      expect(referenceFiles).toHaveLength(2)
      expect(referenceFiles.map((entry) => entry instanceof Blob)).toEqual([true, true])
      expect(Buffer.from(await (referenceFiles[0] as Blob).arrayBuffer())).toEqual(firstReferenceBytes)
      expect(Buffer.from(await (referenceFiles[1] as Blob).arrayBuffer())).toEqual(secondReferenceBytes)
      expect(await readFile(outputPath)).toEqual(imageBytes)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('keeps the request timeout active while reading the JSON response body', async () => {
    vi.stubEnv('OPENAI_IMAGE_API_KEY', 'image-key-for-test')
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const signal = init?.signal
      if (!signal) throw new Error('test expected a request signal')
      return {
        ok: true,
        status: 200,
        async json() {
          return await new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        },
      } as Response
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createOpenAiImageGenerator({ timeoutMs: 20 }).generate({
      prompt: 'test a response body that never finishes',
      outputPath: join(tmpdir(), 'aivoya-openai-image-timeout.png'),
    })).rejects.toThrow('OPENAI_IMAGE_GENERATION_TIMEOUT:20ms')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('enforces the four-reference factory-tour capacity before requesting an edit', async () => {
    vi.stubEnv('OPENAI_IMAGE_API_KEY', 'image-key-for-test')
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(createOpenAiImageGenerator().generate({
      prompt: 'test reference capacity',
      outputPath: join(tmpdir(), 'aivoya-openai-image-reference-cap.png'),
      referenceImagePaths: Array.from({ length: 5 }, (_, index) => `/unused/reference-${index}.png`),
    })).rejects.toThrow('OPENAI_IMAGE_REFERENCE_LIMIT_EXCEEDED:4')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails clearly before making a request when no OpenAI image key is configured', async () => {
    vi.stubEnv('OPENAI_IMAGE_API_KEY', '')
    vi.stubEnv('OPENAI_API_KEY', '')
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(createOpenAiImageGenerator().generate({
      prompt: 'test',
      outputPath: join(tmpdir(), 'aivoya-openai-image-missing-key.png'),
    })).rejects.toThrow('OPENAI_IMAGE_API_KEY_NOT_CONFIGURED')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Codex CLI image generator sandbox', () => {
  it('uses the output directory as cwd with workspace-write by default and accepts explicit opt-in', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-codex-sandbox-test-'))
    const executable = join(directory, 'fake-codex.mjs')
    await writeFile(executable, `#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const args = process.argv.slice(2)
const instruction = args.at(-1) ?? ''
const sandboxIndex = args.indexOf('--sandbox')
const outputPath = instruction.split('\\n').find((line) => line.trim().endsWith('.png'))?.trim()
if (!outputPath) throw new Error('fake codex did not receive an output path')
await mkdir(dirname(outputPath), { recursive: true })
await writeFile(outputPath, Buffer.alloc(2048, 7))
await writeFile(join(process.cwd(), 'invocation.txt'), JSON.stringify({
  cwd: process.cwd(),
  sandbox: args[sandboxIndex + 1],
}))
process.stdout.write('DONE\\n')
`)
    await chmod(executable, 0o755)

    try {
      const defaultOutputDirectory = join(directory, 'default-output')
      const defaultOutputPath = join(defaultOutputDirectory, 'frame.png')
      await createCodexCliImageGenerator({ executable }).generate({
        prompt: 'default sandbox test',
        outputPath: defaultOutputPath,
      })
      const resolvedDefaultOutputDirectory = await realpath(defaultOutputDirectory)
      expect(JSON.parse(await readFile(join(defaultOutputDirectory, 'invocation.txt'), 'utf8')))
        .toEqual({ cwd: resolvedDefaultOutputDirectory, sandbox: 'workspace-write' })

      const optInOutputDirectory = join(directory, 'opt-in-output')
      const optInOutputPath = join(optInOutputDirectory, 'frame.png')
      await createCodexCliImageGenerator({ executable, sandbox: 'danger-full-access' }).generate({
        prompt: 'explicit sandbox test',
        outputPath: optInOutputPath,
      })
      const resolvedOptInOutputDirectory = await realpath(optInOutputDirectory)
      expect(JSON.parse(await readFile(join(optInOutputDirectory, 'invocation.txt'), 'utf8')))
        .toEqual({ cwd: resolvedOptInOutputDirectory, sandbox: 'danger-full-access' })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
