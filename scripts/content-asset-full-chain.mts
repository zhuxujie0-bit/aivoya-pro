import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, normalize, sep } from 'node:path'

import {
  CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS,
  contentAssetWorkflowCheckpointSchema,
  contentAssetWorkflowManifestSchema,
  validateContentAssetWorkflowManifestClosure,
  type ContentAssetWorkflowArtifact,
  type ContentAssetWorkflowCheckpoint,
  type ContentAssetWorkflowCheckpointStep,
} from '@aivoya/contracts'

import {
  createContentAssetPipeline,
  type AppendContentAssetWorkflowArtifactInput,
  type ContentAssetObjectStorePort,
  type ContentAssetPipelineDependencies,
  type ContentAssetPipelineInput,
  type ContentAssetPipelineResult,
  type ContentAssetPdfRendererPort,
  type ContentAssetWorkflowExecution,
  type ContentAssetWorkflowPersistencePort,
  type StartContentAssetWorkflowCheckpointInput,
} from '../apps/worker/src/content-assets/index.ts'

export type ContentAssetFullChainPorts = Omit<
  ContentAssetPipelineDependencies,
  'persistence' | 'objects'
>

export async function runContentAssetFullChain(options: Readonly<{
  input: ContentAssetPipelineInput
  outputDirectory: string
  ports: ContentAssetFullChainPorts
  inputBytes: ReadonlyMap<string, Uint8Array>
  signal?: AbortSignal
}>): Promise<ContentAssetPipelineResult> {
  const persistence = new FileContentAssetWorkflowPersistencePort(
    join(options.outputDirectory, 'state'),
    options.input,
  )
  const objects = new FileContentAssetObjectStorePort(join(options.outputDirectory, 'objects'))
  await persistence.initialize()
  for (const candidate of options.input.uploads) {
    const bytes = options.inputBytes.get(candidate.inputArtifact.artifactId)
    if (!bytes) throw new Error('CONTENT_ASSET_INPUT_BYTES_MISSING')
    await objects.seed(candidate.inputArtifact, bytes)
  }
  return await createContentAssetPipeline({ ...options.ports, persistence, objects })
    .run(options.input, options.signal ? { signal: options.signal } : {})
}

type FileWorkflowState = Readonly<{
  revision: number
  checkpoints: readonly ContentAssetWorkflowCheckpoint[]
  artifacts: readonly ContentAssetWorkflowArtifact[]
}>

export class FileContentAssetWorkflowPersistencePort implements ContentAssetWorkflowPersistencePort {
  private readonly path: string
  private readonly lockPath: string

  constructor(
    private readonly directory: string,
    private readonly input: ContentAssetPipelineInput,
  ) {
    const key = sha256(`${input.tenantId}:${input.jobId}`)
    this.path = join(directory, `${key}.json`)
    this.lockPath = join(directory, `${key}.lock`)
  }

  async initialize(): Promise<void> {
    await this.mutate((state) => state, true)
  }

  async getCheckpoint(input: { step: ContentAssetWorkflowCheckpointStep }) {
    const state = await this.read()
    const checkpoint = state.checkpoints.find(({ step }) => step === input.step)
    if (!checkpoint) throw new Error('CONTENT_ASSET_CHECKPOINT_MISSING')
    return structuredClone(checkpoint)
  }

  async startCheckpoint(input: StartContentAssetWorkflowCheckpointInput) {
    let disposition: 'STARTED' | 'RESUMED' | 'RESTARTED' | 'SUCCEEDED' | 'WAITING_PROVIDER' = 'STARTED'
    const state = await this.mutate((current) => {
      const checkpoint = requiredCheckpoint(current, input.step)
      if (checkpoint.status === 'SUCCEEDED') { disposition = 'SUCCEEDED'; return current }
      if (checkpoint.status === 'WAITING_PROVIDER') { disposition = 'WAITING_PROVIDER'; return current }
      if (checkpoint.status === 'SUBMISSION_UNKNOWN') throw new Error('CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED')
      const newer = input.jobGeneration > checkpoint.jobGeneration
        || (input.jobGeneration === checkpoint.jobGeneration && input.attemptNumber > checkpoint.attemptNumber)
      if (checkpoint.status === 'RUNNING' && !newer) disposition = 'RESUMED'
      else if (checkpoint.status !== 'PENDING') disposition = 'RESTARTED'
      const next = hydrateCheckpoint(input.step, {
        ...checkpoint,
        status: 'RUNNING',
        jobGeneration: input.jobGeneration,
        attemptNumber: input.attemptNumber,
        resourceVersion: checkpoint.resourceVersion + 1,
        inputFingerprint: input.inputFingerprint,
        outputFingerprint: null,
        providerId: input.provider?.providerId ?? null,
        modelId: input.provider?.modelId ?? null,
        modelVersion: input.provider?.modelVersion ?? null,
        profileVersion: input.provider?.profileVersion ?? null,
        templateVersion: input.provider?.templateVersion ?? null,
        promptFingerprint: input.provider?.promptFingerprint ?? null,
        providerRequestKeyHash: input.provider?.providerRequestKeyHash ?? null,
        providerOperationId: null,
        failureCode: null,
        startedAt: checkpoint.startedAt ?? new Date().toISOString(),
        finishedAt: null,
      })
      return replaceCheckpoint(current, next)
    })
    return { disposition, checkpoint: structuredClone(requiredCheckpoint(state, input.step)) }
  }

  async recordProviderOperation(input: Parameters<ContentAssetWorkflowPersistencePort['recordProviderOperation']>[0]) {
    return await this.transition(input, ['RUNNING'], 'WAITING_PROVIDER', {
      providerOperationId: input.providerOperationId,
    })
  }
  async markSubmissionUnknown(input: Parameters<ContentAssetWorkflowPersistencePort['markSubmissionUnknown']>[0]) {
    return await this.transition(input, ['RUNNING'], 'SUBMISSION_UNKNOWN', {
      failureCode: input.failureCode,
      finishedAt: new Date().toISOString(),
    })
  }
  async recordRecoveredProviderOperation(input: Parameters<ContentAssetWorkflowPersistencePort['recordRecoveredProviderOperation']>[0]) {
    return await this.transition(input, ['SUBMISSION_UNKNOWN'], 'WAITING_PROVIDER', {
      providerOperationId: input.providerOperationId,
      failureCode: null,
      finishedAt: null,
    })
  }
  async completeCheckpoint(input: Parameters<ContentAssetWorkflowPersistencePort['completeCheckpoint']>[0]) {
    return await this.transition(input, ['RUNNING', 'WAITING_PROVIDER'], 'SUCCEEDED', {
      outputFingerprint: input.outputFingerprint,
      failureCode: null,
      finishedAt: new Date().toISOString(),
    })
  }
  async failCheckpoint(input: Parameters<ContentAssetWorkflowPersistencePort['failCheckpoint']>[0]) {
    return await this.transition(input, ['RUNNING', 'WAITING_PROVIDER', 'SUBMISSION_UNKNOWN'], 'FAILED', {
      failureCode: input.failureCode,
      finishedAt: new Date().toISOString(),
    })
  }

  async getArtifacts() {
    return structuredClone((await this.read()).artifacts)
  }

  async appendArtifact(input: AppendContentAssetWorkflowArtifactInput) {
    let stored: ContentAssetWorkflowArtifact | undefined
    await this.mutate((current) => {
      const existing = current.artifacts.find(({ artifactKey, artifactVersion }) =>
        artifactKey === input.artifactKey && artifactVersion === input.artifactVersion)
      const candidate = artifactFromInput(input)
      if (existing) {
        if (sha256(JSON.stringify(withoutCreatedAt(existing))) !== sha256(JSON.stringify(withoutCreatedAt(candidate)))) {
          throw new Error('CONTENT_ASSET_ARTIFACT_CONFLICT')
        }
        stored = existing
        return current
      }
      stored = candidate
      return { ...current, artifacts: [...current.artifacts, candidate] }
    })
    return structuredClone(stored!)
  }

  async buildSuccessResult(input: Parameters<ContentAssetWorkflowPersistencePort['buildSuccessResult']>[0]) {
    const state = await this.read()
    const manifest = contentAssetWorkflowManifestSchema.parse(input.manifest)
    validateContentAssetWorkflowManifestClosure({ manifest, artifacts: state.artifacts })
    const manifestArtifact = state.artifacts.find(({ kind, contentFingerprint }) =>
      kind === 'MANIFEST' && contentFingerprint === manifest.manifestFingerprint)
    const image = state.artifacts.find(({ kind }) => kind === 'GENERATED_IMAGE')
    const pdf = (locale: 'zh-CN' | 'en-US') => state.artifacts.find((artifact) =>
      artifact.kind === 'PDF' && artifact.locale === locale)
    if (!manifestArtifact || !image || !pdf('zh-CN') || !pdf('en-US')) {
      throw new Error('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
    }
    return {
      manifestArtifactId: manifestArtifact.artifactId,
      manifestFingerprint: manifest.manifestFingerprint,
      generatedImageArtifactId: image.artifactId,
      pdfArtifacts: (['zh-CN', 'en-US'] as const).map((locale) => ({
        locale,
        artifactId: pdf(locale)!.artifactId,
        contentFingerprint: pdf(locale)!.contentFingerprint,
      })),
    }
  }

  private async transition(
    input: ContentAssetWorkflowExecution & {
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
    },
    allowed: readonly ContentAssetWorkflowCheckpoint['status'][],
    status: ContentAssetWorkflowCheckpoint['status'],
    changes: Partial<ContentAssetWorkflowCheckpoint>,
  ) {
    let output: ContentAssetWorkflowCheckpoint | undefined
    await this.mutate((current) => {
      const checkpoint = requiredCheckpoint(current, input.step)
      if (!allowed.includes(checkpoint.status)
        || checkpoint.resourceVersion !== input.expectedResourceVersion) {
        throw new Error('CONTENT_ASSET_CHECKPOINT_CONFLICT')
      }
      output = hydrateCheckpoint(input.step, {
        ...checkpoint,
        ...changes,
        status,
        resourceVersion: checkpoint.resourceVersion + 1,
      })
      return replaceCheckpoint(current, output)
    })
    return structuredClone(output!)
  }

  private async mutate(
    transform: (state: FileWorkflowState) => FileWorkflowState,
    initialize = false,
  ): Promise<FileWorkflowState> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    await acquireLock(this.lockPath)
    try {
      const current = await this.readUnlocked(initialize)
      const transformed = transform(current)
      const next = { ...transformed, revision: current.revision + 1 }
      const temporary = `${this.path}.${process.pid}.${randomUUID()}.tmp`
      await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
      await rename(temporary, this.path)
      await chmod(this.path, 0o600)
      return next
    } finally {
      await releaseLock(this.lockPath)
    }
  }

  private async read(): Promise<FileWorkflowState> {
    return await this.readUnlocked(false)
  }

  private async readUnlocked(initialize: boolean): Promise<FileWorkflowState> {
    try {
      return JSON.parse(await readFile(this.path, 'utf8')) as FileWorkflowState
    } catch (error) {
      if (!isNotFound(error) || !initialize) throw error
      return {
        revision: 0,
        checkpoints: CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.map((step) =>
          hydrateCheckpoint(step, { jobId: this.input.jobId })),
        artifacts: this.input.uploads.map(({ inputArtifact }) => inputArtifact),
      }
    }
  }
}

export class FileContentAssetObjectStorePort implements ContentAssetObjectStorePort {
  constructor(private readonly directory: string) {}

  async seed(artifact: ContentAssetWorkflowArtifact, bytes: Uint8Array): Promise<void> {
    await this.writeControlled(artifact.objectKey, bytes)
  }

  async put(input: Parameters<ContentAssetObjectStorePort['put']>[0]) {
    const objectKey = `workflow/${input.execution.jobId}/${input.artifactKey}`
    await this.writeControlled(objectKey, input.content)
    return {
      storageProvider: 'file-harness',
      objectKey,
      sha256: sha256(input.content),
      byteSize: BigInt(input.content.byteLength),
    }
  }

  async get(input: Parameters<ContentAssetObjectStorePort['get']>[0]) {
    input.signal.throwIfAborted()
    return Uint8Array.from(await readFile(this.controlledPath(input.artifact.objectKey)))
  }

  private async writeControlled(objectKey: string, content: Uint8Array): Promise<void> {
    const path = this.controlledPath(objectKey)
    await mkdir(join(path, '..'), { recursive: true, mode: 0o700 })
    try {
      const existing = await readFile(path)
      if (!existing.equals(Buffer.from(content))) throw new Error('CONTENT_ASSET_OBJECT_CONFLICT')
    } catch (error) {
      if (!isNotFound(error)) throw error
      await writeFile(path, content, { mode: 0o600, flag: 'wx' })
    }
  }

  private controlledPath(objectKey: string): string {
    if (isAbsolute(objectKey) || normalize(objectKey).startsWith(`..${sep}`)) {
      throw new Error('CONTENT_ASSET_OBJECT_KEY_INVALID')
    }
    return join(this.directory, objectKey)
  }
}

export interface ContentAssetPdfRequest {
  url(): string
  continue(): Promise<unknown> | unknown
  abort(): Promise<unknown> | unknown
}

export interface ContentAssetPdfPage {
  setRequestInterception(enabled: boolean): Promise<unknown>
  on(event: 'request', handler: (request: ContentAssetPdfRequest) => void): unknown
  off(event: 'request', handler: (request: ContentAssetPdfRequest) => void): unknown
  setContent(html: string, options: { waitUntil: 'load'; timeout: number }): Promise<unknown>
  pdf(options: { printBackground: true; format: 'A4'; preferCSSPageSize: true; timeout: number }): Promise<Uint8Array>
  close(): Promise<unknown>
}

export interface ContentAssetPdfBrowser {
  newPage(): Promise<ContentAssetPdfPage>
  close(): Promise<unknown>
}

export function createChromiumContentAssetPdfRendererPort(options: Readonly<{
  launchBrowser?: () => Promise<ContentAssetPdfBrowser>
  timeoutMs?: number
}> = {}): ContentAssetPdfRendererPort {
  const timeoutMs = options.timeoutMs ?? 60_000
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError('CONTENT_ASSET_PDF_TIMEOUT_INVALID')
  return {
    async render(request) {
      request.signal.throwIfAborted()
      const browser = await withDeadline((options.launchBrowser ?? launchChromium)(), timeoutMs)
      try {
        const page = await withDeadline(browser.newPage(), timeoutMs)
        const intercept = (resource: ContentAssetPdfRequest) => {
          const url = resource.url()
          void (url.startsWith('data:') || url.startsWith('about:') ? resource.continue() : resource.abort())
        }
        try {
          await page.setRequestInterception(true)
          page.on('request', intercept)
          await withDeadline(page.setContent(request.html, { waitUntil: 'load', timeout: timeoutMs }), timeoutMs)
          request.signal.throwIfAborted()
          return await withDeadline(page.pdf({
            printBackground: true,
            format: 'A4',
            preferCSSPageSize: true,
            timeout: timeoutMs,
          }), timeoutMs)
        } finally {
          page.off('request', intercept)
          await page.close()
        }
      } finally {
        await browser.close()
      }
    },
  }
}

async function launchChromium(): Promise<ContentAssetPdfBrowser> {
  const { default: puppeteer } = await import('puppeteer')
  const executablePath = process.env.AIVOYA_BROCHURE_CHROME_EXECUTABLE_PATH ?? puppeteer.executablePath()
  return await puppeteer.launch({ headless: true, executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'] }) as unknown as ContentAssetPdfBrowser
}

function hydrateCheckpoint(
  step: ContentAssetWorkflowCheckpointStep,
  overrides: Partial<ContentAssetWorkflowCheckpoint> = {},
): ContentAssetWorkflowCheckpoint {
  return contentAssetWorkflowCheckpointSchema.parse({
    checkpointId: overrides.checkpointId ?? randomUUID(),
    jobId: overrides.jobId ?? '',
    step,
    status: 'PENDING',
    jobGeneration: 0,
    attemptNumber: 0,
    resourceVersion: 0,
    inputFingerprint: null,
    outputFingerprint: null,
    providerId: null,
    modelId: null,
    modelVersion: null,
    profileVersion: null,
    templateVersion: null,
    promptFingerprint: null,
    providerRequestKeyHash: null,
    providerOperationId: null,
    failureCode: null,
    startedAt: null,
    finishedAt: null,
    updatedAt: new Date().toISOString(),
    ...overrides,
  })
}

function artifactFromInput(input: AppendContentAssetWorkflowArtifactInput): ContentAssetWorkflowArtifact {
  return {
    artifactId: input.artifactId,
    jobId: input.jobId,
    artifactKey: input.artifactKey,
    kind: input.kind,
    locale: input.locale,
    checkpointStep: input.checkpointStep,
    schemaVersion: input.schemaVersion,
    artifactVersion: input.artifactVersion,
    contentFingerprint: input.contentFingerprint,
    sha256: input.sha256,
    filename: input.filename,
    mimeType: input.mimeType,
    byteSize: input.byteSize.toString(),
    storageProvider: input.storageProvider,
    objectKey: input.objectKey,
    uploadId: null,
    provenance: { providerId: input.providerId, modelId: input.modelId, modelVersion: input.modelVersion,
      profileVersion: input.profileVersion, templateVersion: input.templateVersion,
      promptFingerprint: input.promptFingerprint },
    sources: [...input.sources],
    createdAt: new Date().toISOString(),
  }
}

function replaceCheckpoint(state: FileWorkflowState, checkpoint: ContentAssetWorkflowCheckpoint): FileWorkflowState {
  return { ...state, checkpoints: state.checkpoints.map((current) =>
    current.step === checkpoint.step ? checkpoint : current) }
}

function requiredCheckpoint(state: FileWorkflowState, step: ContentAssetWorkflowCheckpointStep) {
  const checkpoint = state.checkpoints.find((candidate) => candidate.step === step)
  if (!checkpoint) throw new Error('CONTENT_ASSET_CHECKPOINT_MISSING')
  return checkpoint
}

async function acquireLock(path: string): Promise<void> {
  const deadline = Date.now() + 2_000
  while (true) {
    try {
      await mkdir(path, { mode: 0o700 })
    } catch (error) {
      if (!isExists(error) || Date.now() >= deadline) throw new Error('CONTENT_ASSET_CHECKPOINT_LOCKED')
      if (await staleLock(path, 30_000)) {
        await releaseLock(path)
        continue
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
      continue
    }
    try {
      await writeFile(join(path, 'owner.json'), JSON.stringify({
        pid: process.pid,
        createdAt: new Date().toISOString(),
      }), { mode: 0o600, flag: 'wx' })
      return
    } catch {
      await releaseLock(path)
      throw new Error('CONTENT_ASSET_CHECKPOINT_LOCKED')
    }
  }
}

async function staleLock(path: string, ttlMs: number): Promise<boolean> {
  try {
    const owner = JSON.parse(await readFile(join(path, 'owner.json'), 'utf8')) as {
      pid?: unknown
      createdAt?: unknown
    }
    const createdAt = typeof owner.createdAt === 'string' ? Date.parse(owner.createdAt) : Number.NaN
    if (Number.isFinite(createdAt) && Date.now() - createdAt > ttlMs) return true
    return typeof owner.pid === 'number' && !processExists(owner.pid)
  } catch {
    try {
      return Date.now() - (await stat(path)).mtimeMs > ttlMs
    } catch {
      return false
    }
  }
}

function processExists(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid < 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error
      && (error as { code?: unknown }).code === 'EPERM'
  }
}

async function releaseLock(path: string): Promise<void> {
  await unlink(join(path, 'owner.json')).catch(() => undefined)
  await rmdir(path).catch(() => undefined)
}

async function withDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('CONTENT_ASSET_PDF_TIMEOUT')), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function withoutCreatedAt(artifact: ContentAssetWorkflowArtifact) {
  const copy = { ...artifact }
  delete (copy as { createdAt?: string }).createdAt
  return copy
}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function isNotFound(error: unknown): boolean {
  return hasCode(error, 'ENOENT')
}
function isExists(error: unknown): boolean {
  return hasCode(error, 'EEXIST')
}
function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error
    && (error as { code?: unknown }).code === code
}
