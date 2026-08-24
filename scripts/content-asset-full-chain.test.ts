import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ContentAssetWorkflowArtifact } from '@aivoya/contracts'
import { expect, test, vi } from 'vitest'

import type { ContentAssetPipelineInput } from '../apps/worker/src/content-assets/index.js'
import {
  FileContentAssetObjectStorePort,
  FileContentAssetWorkflowPersistencePort,
  createChromiumContentAssetPdfRendererPort,
} from './content-asset-full-chain.mjs'

const sha = (letter: string) => letter.repeat(64)

test('file checkpoint CAS permits only one concurrent writer for one resourceVersion', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-content-cas-'))
  const input = fixtureInput()
  const store = new FileContentAssetWorkflowPersistencePort(directory, input)
  await store.initialize()
  const started = await store.startCheckpoint({
    tenantId: input.tenantId,
    jobId: input.jobId,
    jobGeneration: 0,
    attemptNumber: 1,
    step: 'IMAGE_GENERATION',
    inputFingerprint: sha('a'),
    provider: {
      providerId: 'aivo-internal', modelId: 'gpt-image-2', modelVersion: '2026-08-24',
      profileVersion: 'r9/1', templateVersion: null, promptFingerprint: sha('b'),
      providerRequestKeyHash: sha('c'),
    },
  })

  const writes = await Promise.allSettled([
    store.recordProviderOperation({
      tenantId: input.tenantId, jobId: input.jobId, jobGeneration: 0, attemptNumber: 1,
      step: 'IMAGE_GENERATION', expectedResourceVersion: started.checkpoint.resourceVersion,
      providerOperationId: 'operation-a',
    }),
    store.recordProviderOperation({
      tenantId: input.tenantId, jobId: input.jobId, jobGeneration: 0, attemptNumber: 1,
      step: 'IMAGE_GENERATION', expectedResourceVersion: started.checkpoint.resourceVersion,
      providerOperationId: 'operation-b',
    }),
  ])

  expect(writes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  expect(writes.filter(({ status }) => status === 'rejected')).toHaveLength(1)
  const checkpoint = await store.getCheckpoint({
    tenantId: input.tenantId, jobId: input.jobId, step: 'IMAGE_GENERATION',
  })
  expect(checkpoint.status).toBe('WAITING_PROVIDER')
  expect(['operation-a', 'operation-b']).toContain(checkpoint.providerOperationId)
})

test.each([
  { label: 'dead owner', pid: 999_999_999, createdAt: new Date().toISOString() },
  { label: 'expired TTL', pid: process.pid, createdAt: '2000-01-01T00:00:00.000Z' },
])('file checkpoint lock recovers a stale $label lock', async ({ pid, createdAt }) => {
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-content-stale-lock-'))
  const input = fixtureInput()
  const store = new FileContentAssetWorkflowPersistencePort(directory, input)
  await store.initialize()
  const key = createHash('sha256').update(`${input.tenantId}:${input.jobId}`).digest('hex')
  const lock = join(directory, `${key}.lock`)
  await mkdir(lock, { mode: 0o700 })
  await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid, createdAt }), { mode: 0o600 })

  await expect(store.startCheckpoint({
    tenantId: input.tenantId,
    jobId: input.jobId,
    jobGeneration: 0,
    attemptNumber: 1,
    step: 'EVIDENCE',
    inputFingerprint: sha('d'),
    provider: null,
  })).resolves.toMatchObject({ disposition: 'STARTED' })
})

test('file object store rejects traversal and reads only controlled artifact bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-content-objects-'))
  const store = new FileContentAssetObjectStorePort(directory)
  const artifact = inputArtifact(randomUUID(), randomUUID(), '1')
  await store.seed(artifact, Uint8Array.of(1, 2, 3))

  await expect(store.get({ artifact, signal: new AbortController().signal }))
    .resolves.toEqual(Uint8Array.of(1, 2, 3))
  await expect(store.get({
    artifact: { ...artifact, objectKey: '../../private' },
    signal: new AbortController().signal,
  })).rejects.toThrow('CONTENT_ASSET_OBJECT_KEY_INVALID')
})

test('Chromium renderer permits data/about resources and aborts every network request', async () => {
  const decisions: string[] = []
  let handler: ((request: { url(): string; continue(): void; abort(): void }) => void) | undefined
  const page = {
    setRequestInterception: vi.fn(async () => undefined),
    on: vi.fn((_event: 'request', next: typeof handler) => { handler = next }),
    off: vi.fn(() => undefined),
    async setContent() {
      handler?.({ url: () => 'data:image/png;base64,AA==', continue: () => decisions.push('data:continue'), abort: () => decisions.push('data:abort') })
      handler?.({ url: () => 'https://attacker.example/tracker', continue: () => decisions.push('https:continue'), abort: () => decisions.push('https:abort') })
    },
    async pdf() { return Uint8Array.from(Buffer.from('%PDF-1.7\nfixture')) },
    close: vi.fn(async () => undefined),
  }
  const browser = { newPage: async () => page, close: vi.fn(async () => undefined) }
  const renderer = createChromiumContentAssetPdfRendererPort({ launchBrowser: async () => browser })

  await renderer.render({
    locale: 'zh-CN', html: '<img src="data:image/png;base64,AA==">',
    signal: new AbortController().signal,
  })

  expect(page.setRequestInterception).toHaveBeenCalledWith(true)
  expect(decisions).toEqual(['data:continue', 'https:abort'])
  expect(page.close).toHaveBeenCalledOnce()
  expect(browser.close).toHaveBeenCalledOnce()
})

test('Chromium renderer bounds a stalled render and still closes page/browser', async () => {
  const page = {
    setRequestInterception: async () => undefined,
    on: () => undefined,
    off: () => undefined,
    setContent: () => new Promise<never>(() => undefined),
    pdf: async () => Uint8Array.of(),
    close: vi.fn(async () => undefined),
  }
  const browser = { newPage: async () => page, close: vi.fn(async () => undefined) }
  const renderer = createChromiumContentAssetPdfRendererPort({
    launchBrowser: async () => browser,
    timeoutMs: 10,
  })

  await expect(renderer.render({
    locale: 'en-US', html: '<html></html>', signal: new AbortController().signal,
  })).rejects.toThrow('CONTENT_ASSET_PDF_TIMEOUT')
  expect(page.close).toHaveBeenCalledOnce()
  expect(browser.close).toHaveBeenCalledOnce()
})

function fixtureInput(): ContentAssetPipelineInput {
  const tenantId = randomUUID()
  const jobId = randomUUID()
  const uploads = Array.from({ length: 5 }, (_, index) => {
    const uploadId = randomUUID()
    return {
      upload: {
        id: uploadId, originalName: `input-${index}.png`, declaredMimeType: 'image/png',
        detectedMimeType: 'image/png', declaredSize: '3', verifiedSize: '3',
        sha256: String(index + 1).repeat(64), status: 'COMPLETED' as const,
        partSize: '5242880', partCount: 1, expiresAt: '2026-08-25T00:00:00.000Z',
        completedAt: '2026-08-24T00:00:00.000Z', createdAt: '2026-08-24T00:00:00.000Z',
      },
      width: 1200,
      height: 1200,
      privacyFlags: [],
      inputArtifact: inputArtifact(jobId, uploadId, String(index + 1)),
    }
  })
  return {
    schemaVersion: 'content-asset-workflow-runtime-input/1',
    tenantId,
    jobId,
    workflowRunId: jobId,
    jobGeneration: 0,
    attemptNumber: 1,
    workflowVersion: 'content-asset-workflow/1',
    inputFingerprint: sha('9'),
    uploads,
    imageGeneration: { prompt: 'runtime only', promptProfileVersion: 'r9/1', providerProfileVersion: 'r9/1' },
    regionalCopy: { promptProfileVersion: 'copy/1', modelProfileVersion: 'copy/1',
      regionProfileVersions: { 'zh-CN': 'zh/1', 'en-US': 'en/1' } },
  }
}

function inputArtifact(jobId: string, uploadId: string, letter: string): ContentAssetWorkflowArtifact {
  return {
    artifactId: uploadId,
    jobId,
    artifactKey: `input-image:${uploadId}`,
    kind: 'INPUT_IMAGE',
    locale: null,
    checkpointStep: null,
    schemaVersion: 'content-asset-input-image/1',
    artifactVersion: '1',
    contentFingerprint: sha(letter),
    sha256: sha(letter),
    filename: 'input.png',
    mimeType: 'image/png',
    byteSize: '3',
    storageProvider: 'file-harness',
    objectKey: `input/${uploadId}`,
    uploadId,
    provenance: { providerId: null, modelId: null, modelVersion: null, profileVersion: null,
      templateVersion: null, promptFingerprint: null },
    sources: [],
    createdAt: '2026-08-24T00:00:00.000Z',
  }
}
