import { join } from 'node:path'
import { app, BrowserWindow, nativeImage, protocol, safeStorage } from 'electron'
import { createDesktopApiRuntime } from './auth/desktop-api.js'
import { ImageAssetService, type ImageUploadInput } from './images/image-assets.js'
import { CollectionOrchestrator } from './automation/collection-orchestrator.js'
import { ImageTransfer } from './automation/image-transfer.js'
import { registerIpcHandlers } from './ipc.js'
import { openDesktopDatabase } from './storage/database.js'
import { cleanupDirtyContacts } from './storage/contact-cleanup.js'
import { repairPlaceholderNames } from './storage/name-repair.js'
import { aiCleanCandidate, applyAiClean } from './extraction/ai-cleaner.js'
import { judgeIndustryRelevance } from './extraction/industry-relevance.js'
import type { LeadCandidatePayload } from '@aivoya/contracts'
import { TaskRepository } from './storage/task-repository.js'
import { CandidateRepository } from './storage/candidate-repository.js'
import { ImportMarkRepository } from './storage/import-mark-repository.js'
import { SettingsRepository } from './storage/settings-repository.js'
import { DesktopTelemetry } from './telemetry.js'
import { createDesktopWindow, registerRendererProtocol } from './window.js'
import { resolveDesktopRuntimeConfig } from './runtime-config.js'

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}])

const startupDiagnostic = (stage: string) => {
  if (process.env.AIVOYA_STARTUP_DIAGNOSTICS === '1') process.stderr.write(`AIVOYA_STARTUP:${stage}\n`)
}
startupDiagnostic('module_loaded')
if (process.argv.includes('--version')) {
  process.stdout.write(`${app.getVersion()}\n`)
  process.exit(0)
}
void bootstrap().catch((error: unknown) => {
  process.stderr.write(`AIVOYA_DESKTOP_STARTUP_FAILED:${error instanceof Error ? error.message : 'UNKNOWN'}\n`)
  app.exit(1)
})

async function bootstrap(): Promise<void> {
  startupDiagnostic('waiting_for_ready')
  await app.whenReady()
  startupDiagnostic('ready')
  const { apiBaseUrl, webOrigin } = resolveDesktopRuntimeConfig({
    isPackaged: app.isPackaged,
    env: process.env,
  })
  const api = createDesktopApiRuntime({
    baseUrl: apiBaseUrl,
    credentialPath: join(app.getPath('userData'), 'credentials', 'desktop-session.json'),
    safeStorage,
  })
  await api.session.restore()
  startupDiagnostic('session_restored')
  const database = openDesktopDatabase(join(app.getPath('userData'), 'lead-collector.sqlite'))
  // 存量数据清洗：提取规则升级前入库的脏电话/邮箱在这里幂等清掉。
  // 存量修复是增强项，任何失败都不能阻断启动——这里曾因写错列名导致整个应用起不来。
  try {
    const names = repairPlaceholderNames(database.raw)
    if (names.repaired > 0) console.warn(`[cleanup] repaired ${names.repaired} placeholder company names`)
  } catch (error) {
    console.warn('[cleanup] placeholder name repair skipped:', (error as Error).message)
  }
  const cleanup = cleanupDirtyContacts(database.raw)
  if (cleanup.removedContacts > 0) {
    console.warn(`[cleanup] removed ${cleanup.removedContacts} dirty contacts from ${cleanup.updatedCandidates} candidates`)
  }
  const tasks = new TaskRepository(database)
  const candidates = new CandidateRepository(database)
  const importMarks = new ImportMarkRepository(database)
  const settings = new SettingsRepository(database)
  const telemetry = new DesktopTelemetry({
    enabled: () => settings.get().analyticsEnabled,
    version: app.getVersion(),
    write: (line) => process.stdout.write(`${line}\n`),
  })
  telemetry.record('app_started', {})
  tasks.recoverInterruptedTasks(new Date())
  const images = new ImageAssetService({
    assetRoot: join(app.getPath('userData'), 'task-assets'),
    upload: (input) => uploadImage(api, input),
    thumbnail: (_mimeType, bytes) => nativeImage.createFromBuffer(bytes)
      .resize({ width: 160, height: 160, quality: 'good' }).toDataURL(),
  })
  registerRendererProtocol()
  let collection: CollectionOrchestrator | undefined
  const imageTransfer = new ImageTransfer({
    assetRoot: join(app.getPath('userData'), 'task-assets'),
    getActivePlan: () => collection?.activePlan(),
  })
  const composition = await createDesktopWindow(undefined, imageTransfer)
  startupDiagnostic('window_created')
  let browser = composition.browser
  collection = new CollectionOrchestrator(browser, tasks, candidates, telemetry, aiCleanWithDeepseek(settings), relevanceWithDeepseek(settings))
  registerIpcHandlers(
    api,
    tasks,
    candidates,
    importMarks,
    settings,
    telemetry,
    webOrigin,
    images,
    () => browser,
    () => {
      if (!collection) throw new Error('COLLECTION_NOT_READY')
      return collection
    },
  )

  app.once('before-quit', () => database.close())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createDesktopWindow(undefined, imageTransfer).then((next) => {
      browser = next.browser
      collection = new CollectionOrchestrator(browser, tasks, candidates, telemetry, aiCleanWithDeepseek(settings), relevanceWithDeepseek(settings))
    })
  })
}

async function uploadImage(
  api: ReturnType<typeof createDesktopApiRuntime>,
  input: ImageUploadInput,
): Promise<string> {
  // 免密本地模式下图片只用于本地上传到 Google Lens，不需要服务端 uploadId；
  // 直接返回由内容哈希推导的确定性 UUID，避免要求登录。
  if (!(await api.session.state()).signedIn) return localImageUploadId(input.sha256)
  return api.authenticated(async () => {
    const idempotencyKey = `desktop-image-create-${input.sha256}`
    const created = await api.uploads.create({
      originalName: input.originalName,
      declaredMimeType: input.mimeType,
      size: String(input.bytes.byteLength),
      sha256: input.sha256,
    }, { idempotencyKey })
    const partSize = Number(created.partSize)
    const partNumbers = Array.from({ length: created.partCount }, (_, index) => index + 1)
    const completed: Array<{ partNumber: number; etag: string }> = []
    for (let offset = 0; offset < partNumbers.length; offset += 100) {
      const signed = await api.uploads.signParts(created.uploadId, {
        partNumbers: partNumbers.slice(offset, offset + 100),
      })
      for (const part of signed.parts) {
        const start = (part.partNumber - 1) * partSize
        const response = await fetch(part.url, {
          method: 'PUT',
          body: input.bytes.subarray(start, Math.min(start + partSize, input.bytes.byteLength)),
        })
        if (!response.ok) throw new Error('IMAGE_UPLOAD_PART_FAILED')
        const etag = response.headers.get('etag')
        if (!etag) throw new Error('IMAGE_UPLOAD_ETAG_MISSING')
        completed.push({ partNumber: part.partNumber, etag })
      }
    }
    await api.uploads.complete(created.uploadId, { parts: completed }, {
      idempotencyKey: `desktop-image-complete-${created.uploadId}`,
    })
    return created.uploadId
  })
}

function localImageUploadId(sha256: string): string {
  const hex = sha256.slice(0, 32).split('')
  hex[12] = '4'
  hex[16] = ['8', '9', 'a', 'b'][Number.parseInt(hex[16]!, 16) % 4]!
  return `${hex.slice(0, 8).join('')}-${hex.slice(8, 12).join('')}-${hex.slice(12, 16).join('')}-${hex.slice(16, 20).join('')}-${hex.slice(20).join('')}`
}

// 行业相关性判定：没配 Key 时返回 null，等同于“无法判定”，候选照常保留。
function relevanceWithDeepseek(settings: SettingsRepository) {
  return async (
    candidate: LeadCandidatePayload,
    target: { product: string; roles: readonly string[] },
  ) => {
    const apiKey = settings.get().deepseekApiKey
    if (!apiKey) return null
    return judgeIndustryRelevance(candidate, target, apiKey)
  }
}

// 每次清洗时实时读取设置里的 Key，用户在设置页改完立即生效。
function aiCleanWithDeepseek(settings: SettingsRepository) {
  return async (candidate: LeadCandidatePayload): Promise<LeadCandidatePayload> => {
    const apiKey = settings.get().deepseekApiKey
    if (!apiKey) return candidate
    const clean = await aiCleanCandidate(candidate, apiKey)
    return clean ? applyAiClean(candidate, clean) : candidate
  }
}
