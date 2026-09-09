import { join } from 'node:path'
import { app, BrowserWindow, nativeImage, net, protocol, safeStorage, session } from 'electron'
import { createDesktopApiRuntime } from './auth/desktop-api.js'
import { ImageAssetService, type ImageUploadInput } from './images/image-assets.js'
import { backfillThumbnails, createCandidateThumbnailStore } from './images/candidate-thumbnails.js'
import { CollectionOrchestrator } from './automation/collection-orchestrator.js'
import { ImageTransfer } from './automation/image-transfer.js'
import { registerIpcHandlers } from './ipc.js'
import { openDesktopDatabase } from './storage/database.js'
import { claimUnownedLocalData } from './storage/ownership.js'
import { cleanupDirtyContacts } from './storage/contact-cleanup.js'
import { repairPlaceholderNames } from './storage/name-repair.js'
import { aiCleanCandidate, applyAiClean } from './extraction/ai-cleaner.js'
import { resolveChatModel } from './ai-models.js'
import { judgeIndustryRelevance } from './extraction/industry-relevance.js'
import { refineSearchQueries } from './planner/query-generator.js'
import type { LeadCandidatePayload, SearchPlan } from '@aivoya/contracts'
import { TaskRepository } from './storage/task-repository.js'
import { CandidateRepository } from './storage/candidate-repository.js'
import { ImportMarkRepository } from './storage/import-mark-repository.js'
import { DecisionMakerRepository } from './storage/decision-maker-repository.js'
import { realisticUserAgent } from './automation/user-agent.js'
import { SettingsRepository } from './storage/settings-repository.js'
import { DesktopTelemetry } from './telemetry.js'
import { createDesktopWindow, registerRendererProtocol, registerThumbnailProtocol } from './window.js'
import { resolveDesktopRuntimeConfig } from './runtime-config.js'
import { installInstanceLock, type InstanceLockController } from './instance-lock.js'

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}, {
  // 候选企业的发现缩略图。单独一个 scheme 而不是挂进 app://：
  // app:// 的路径守卫（safeRendererPath）被 security.test.ts 逐条守着，
  // 混进一条指向 userData 的分支会让那份保证变模糊。
  scheme: 'media',
  privileges: { standard: true, secure: true, supportFetchAPI: false },
}])

const startupDiagnostic = (stage: string) => {
  if (process.env.AIVOYA_STARTUP_DIAGNOSTICS === '1') process.stderr.write(`AIVOYA_STARTUP:${stage}\n`)
}
startupDiagnostic('module_loaded')
if (process.argv.includes('--version')) {
  process.stdout.write(`${app.getVersion()}\n`)
  process.exit(0)
}
const instanceLock = installInstanceLock(app)
if (instanceLock.primary) void bootstrap(instanceLock).catch((error: unknown) => {
  process.stderr.write(`AIVOYA_DESKTOP_STARTUP_FAILED:${error instanceof Error ? error.message : 'UNKNOWN'}\n`)
  app.exit(1)
})

async function bootstrap(lock: InstanceLockController): Promise<void> {
  startupDiagnostic('waiting_for_ready')
  await app.whenReady()
  startupDiagnostic('ready')
  // 全局把默认 UA 里的 Electron/产品名标记洗掉，伪装成干净 Chrome：领英登录窗口、Google SSO
  // 弹窗、内嵌采集浏览器都受它管，避免被判成内嵌浏览器而强制升级验证（passkey）。
  app.userAgentFallback = realisticUserAgent(app.userAgentFallback)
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
  // 归属认领必须在数据库打开之后、仓储构造之前：仓储的每个枚举都带归属谓词，
  // 存量行还挂在 '' 上的话，恢复出来的队列会是空的。
  // 会话在 :55 已经 restore 过，此刻主体是这一轮启动的最终值。
  const bootState = api.session.state()
  const claimOwnership = (userId: string) => claimUnownedLocalData(database.raw, userId)
  if (bootState.signedIn) {
    const claimed = claimOwnership(bootState.principal.user.id)
    if (claimed.tasks > 0 || claimed.candidates > 0) {
      console.warn(`[ownership] claimed ${claimed.tasks} tasks / ${claimed.candidates} candidates / ${claimed.importMarks} marks`)
    }
  }
  const tasks = new TaskRepository(database)
  const candidates = new CandidateRepository(database)
  const importMarks = new ImportMarkRepository(database)
  const decisionMakers = new DecisionMakerRepository(database)
  // 首次启动跟随系统语言（老用户库里已有设置，走不到默认值）。
  const settings = new SettingsRepository(database, app.getLocale())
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
  const thumbnails = createCandidateThumbnailStore({
    root: join(app.getPath('userData'), 'candidate-thumbnails'),
    // 统一转 JPEG 并限制到 320px：产品图只用来在列表里做视觉识别，
    // 原图动辄几百 KB，没必要为此撑大 userData。解不出图的字节返回空 Buffer。
    toJpeg: (bytes) => {
      const image = nativeImage.createFromBuffer(bytes)
      if (image.isEmpty()) return Buffer.alloc(0)
      return image.resize({ width: 320, quality: 'good' }).toJPEG(78)
    },
    // 必须走 Chromium 网络栈，不能用 Node 的全局 fetch：
    // 后者不认系统代理，实测抓 encrypted-tbn0.gstatic.com 直接超时。
    // 绑到采集用的那个 session 分区，代理与 cookie 与可见浏览器完全一致。
    fetchImpl: (input, init) => net.fetch(
      input as string,
      { ...init, session: session.fromPartition('persist:aivoya-public-search') } as Parameters<typeof net.fetch>[1],
    ),
  })
  registerThumbnailProtocol(thumbnails)
  // 存量回填：升级前采集的候选有 imageUrl 但本地没有字节。后台串行补，不 await——
  // 抓不到只是没有配图，绝不能拖慢启动或让启动失败。
  // 一定要把「试了几条、成了几条」都打出来：这条链路第一次上线时全部失败
  // （Node 的 fetch 不走系统代理），而当时代码把失败全吞了，日志上完全看不出来。
  const pendingThumbnails = candidates.listDiscoveredImages()
  if (pendingThumbnails.length > 0) {
    void backfillThumbnails(thumbnails, pendingThumbnails)
      .then((saved) => console.warn(`[thumbnails] backfilled ${saved}/${pendingThumbnails.length} discovery images`))
      .catch((error: unknown) => console.warn('[thumbnails] backfill skipped:', (error as Error).message))
  }
  let collection: CollectionOrchestrator | undefined
  const imageTransfer = new ImageTransfer({
    assetRoot: join(app.getPath('userData'), 'task-assets'),
    getActivePlan: () => collection?.activePlan(),
  })
  const composition = await createDesktopWindow(undefined, imageTransfer)
  lock.registerWindow(composition.window)
  startupDiagnostic('window_created')
  let browser = composition.browser
  collection = new CollectionOrchestrator(browser, composition.enrichmentBrowser, tasks, candidates, telemetry, aiCleanWithModel(settings), relevanceWithModel(settings), {
    // 只用于从队列里挑下一个任务；正在跑的那一轮用 adoptTask 时绑定的归属。
    currentOwner: () => {
      const state = api.session.state()
      return state.signedIn ? state.principal.user.id : ''
    },
    saveThumbnail: (candidateId, imageUrl) => thumbnails.save(candidateId, imageUrl),
    enrichmentBrowsers: composition.enrichmentBrowsers,
    expandQueries: expandQueriesWithModel(settings),
  })
  const initialCollection = collection
  composition.window.once('close', () => initialCollection.pause())
  collection.setBackgroundMode(true)
  collection.restoreQueue()
  registerIpcHandlers(
    api,
    tasks,
    candidates,
    importMarks,
    decisionMakers,
    settings,
    telemetry,
    webOrigin,
    images,
    () => browser,
    () => {
      if (!collection) throw new Error('COLLECTION_NOT_READY')
      return collection
    },
    claimOwnership,
  )

  app.once('before-quit', () => database.close())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createDesktopWindow(undefined, imageTransfer).then((next) => {
      lock.registerWindow(next.window)
      browser = next.browser
      collection = new CollectionOrchestrator(browser, next.enrichmentBrowser, tasks, candidates, telemetry, aiCleanWithModel(settings), relevanceWithModel(settings), {
        currentOwner: () => {
          const state = api.session.state()
          return state.signedIn ? state.principal.user.id : ''
        },
        saveThumbnail: (candidateId, imageUrl) => thumbnails.save(candidateId, imageUrl),
        enrichmentBrowsers: next.enrichmentBrowsers,
        expandQueries: expandQueriesWithModel(settings),
      })
      const nextCollection = collection
      next.window.once('close', () => nextCollection.pause())
      collection.setBackgroundMode(true)
      collection.restoreQueue()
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

// 行业相关性判定：模型没配 Key 时返回 null，等同于“无法判定”，候选照常保留。
function relevanceWithModel(settings: SettingsRepository) {
  return async (
    candidate: LeadCandidatePayload,
    target: { product: string; roles: readonly string[] },
  ) => {
    const model = resolveChatModel(settings)
    if (!model.apiKey) return null
    return judgeIndustryRelevance(candidate, target, model)
  }
}

// 每次清洗时实时读取设置里选中的模型，用户在对话框切换后立即生效。
function aiCleanWithModel(settings: SettingsRepository) {
  return async (candidate: LeadCandidatePayload, siteText?: string): Promise<LeadCandidatePayload> => {
    const model = resolveChatModel(settings)
    if (!model.apiKey) return candidate
    const clean = await aiCleanCandidate(candidate, model, siteText)
    return clean ? applyAiClean(candidate, clean) : candidate
  }
}

// 补齐循环：现有检索式跑完仍不足目标数时，把已试过的词 + 已找到的域名 + 缺口交给模型，
// 让它生成一批新角度的英文检索式（补量并提质）。没配 key / 调用失败返回空数组，采集照常收尾。
function expandQueriesWithModel(settings: SettingsRepository) {
  return async (input: {
    readonly plan: SearchPlan
    readonly triedQueries: readonly string[]
    readonly foundDomains: readonly string[]
    readonly need: number
  }): Promise<readonly string[]> => {
    const model = resolveChatModel(settings)
    if (!model.apiKey) return []
    const refined = await refineSearchQueries({
      product: input.plan.originalInput,
      roles: input.plan.companyRoles,
      triedQueries: input.triedQueries,
      foundDomains: input.foundDomains,
      need: input.need,
    }, model)
    return refined ?? []
  }
}
