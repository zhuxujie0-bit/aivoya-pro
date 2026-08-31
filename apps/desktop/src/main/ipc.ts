import { writeFile } from 'node:fs/promises'
import {
  GenerateSearchPlanRequestSchema,
  InterpretDraftRequestSchema,
  LeadImportPreviewRequestSchema,
  SearchPlanSchema,
  type LeadCandidatePayload,
} from '@aivoya/contracts'
import { app, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import {
  BrowserBoundsSchema,
  DuplicateResolveInputSchema,
  DesktopSettingsSchema,
  ClearLocalDataInputSchema,
  DesktopAuthLoginInputSchema,
  ImageDeleteInputSchema,
  ImagePickInputSchema,
  IPC_CHANNELS,
  LeadCommitIpcSchema,
  OpenLeadInputSchema,
  ResultEditInputSchema,
  ResultsTaskInputSchema,
  SaveTaskPlanInputSchema,
} from '../shared/ipc.js'
import type { DesktopApiRuntime } from './auth/desktop-api.js'
import { localGeneratePlan, localInterpret } from './planner/local-planner.js'
import { generateSearchQueries } from './planner/query-generator.js'
import { committedRemovalIds, dedupeForImport } from './storage/import-batch.js'
import type { TaskRepository } from './storage/task-repository.js'
import type { ImageAssetService } from './images/image-assets.js'
import type { BrowserHost } from './automation/browser-host.js'
import type { CollectionOrchestrator } from './automation/collection-orchestrator.js'
import type { CandidateRepository } from './storage/candidate-repository.js'
import { commitImportMarks, previewImportMarks, type ImportMarkRepository } from './storage/import-mark-repository.js'
import type { SettingsRepository } from './storage/settings-repository.js'
import type { DesktopTelemetry } from './telemetry.js'
import { loginFailure } from './auth/login-failure.js'

export function registerIpcHandlers(
  api: DesktopApiRuntime,
  tasks: TaskRepository,
  candidates: CandidateRepository,
  importMarks: ImportMarkRepository,
  settings: SettingsRepository,
  telemetry: DesktopTelemetry,
  webOrigin: string,
  images: ImageAssetService,
  getBrowser: () => BrowserHost,
  getCollection: () => CollectionOrchestrator,
): void {
  ipcMain.handle(IPC_CHANNELS.appGetVersion, trusted(() => app.getVersion()))
  ipcMain.handle(IPC_CHANNELS.appOpenLead, trusted(async (value: unknown) => {
    const { leadId } = OpenLeadInputSchema.parse(value)
    const origin = configuredWebOrigin(webOrigin)
    await shell.openExternal(`${origin}/leads?leadId=${encodeURIComponent(leadId)}`)
  }))
  ipcMain.handle(IPC_CHANNELS.authState, trusted(() => api.session.state()))
  ipcMain.handle(IPC_CHANNELS.authLogin, trusted(async (value: unknown) => {
    const input = DesktopAuthLoginInputSchema.parse(value)
    try {
      const state = await api.session.login(input)
      telemetry.record('login_completed', { status: 'success' })
      return { ok: true as const, state }
    } catch (error) {
      telemetry.record('login_completed', { status: 'failed' })
      return loginFailure(error)
    }
  }))
  ipcMain.handle(IPC_CHANNELS.authLogout, trusted(() => api.session.logout()))
  ipcMain.handle(IPC_CHANNELS.settingsGet, trusted(() => settings.get()))
  ipcMain.handle(IPC_CHANNELS.settingsSave, trusted((value: unknown) => settings.save(DesktopSettingsSchema.parse(value))))
  ipcMain.handle(IPC_CHANNELS.settingsClearData, trusted(async (value: unknown) => {
    ClearLocalDataInputSchema.parse(value)
    getCollection().pause()
    await images.clearAll()
    return settings.clearLocalDiscoveryData()
  }))
  ipcMain.handle(IPC_CHANNELS.plannerInterpret, trusted(async (value: unknown) => {
    const request = InterpretDraftRequestSchema.parse(value)
    if (!(await api.session.state()).signedIn) return localInterpret(request)
    return api.authenticated(() => api.leads.interpretDraft(request))
  }))
  ipcMain.handle(IPC_CHANNELS.plannerGenerate, trusted(async (value: unknown) => {
    const request = GenerateSearchPlanRequestSchema.parse(value)
    // 计划生成始终走本地，已登录也不调服务端 LLM：服务端 prompt 规则曾与本地不一致
    // （把坐标编进检索式导致地图搜索定位错误）。用设置里的 DeepSeek key 把中文产品词
    // 转成面向企业的英文检索式；没配 key 或调用失败时回落到原始输入。
    const apiKey = settings.get().deepseekApiKey
    const queries = apiKey ? await generateSearchQueries(request.draft, apiKey) : null
    return localGeneratePlan(request, queries ?? undefined)
  }))
  ipcMain.handle(IPC_CHANNELS.tasksList, trusted(() => tasks.list()))
  ipcMain.handle(IPC_CHANNELS.tasksSavePlan, trusted((value: unknown) => {
    const input = SaveTaskPlanInputSchema.parse(value)
    const existing = tasks.get(input.taskId)
    const task = existing ?? tasks.createDraft(input.draft, input.taskId)
    if (existing && JSON.stringify(existing.draft) !== JSON.stringify(input.draft)) {
      throw new Error('TASK_DRAFT_CHANGED')
    }
    tasks.savePlan(task.id, input.plan)
    if (tasks.get(task.id)?.status === 'draft') tasks.transition(task.id, 'ready')
    telemetry.record('plan_confirmed', { taskStatus: 'ready', sourceCount: input.plan.tasks.length })
    return tasks.get(task.id)
  }))
  ipcMain.handle(IPC_CHANNELS.imagesPick, trusted(async (value: unknown) => {
    const input = ImagePickInputSchema.parse(value)
    const selection = await dialog.showOpenDialog({
      title: '选择产品图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '产品图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    })
    if (selection.canceled) return []
    return images.importFiles(input.taskId, selection.filePaths, input.existingCount)
  }))
  ipcMain.handle(IPC_CHANNELS.imagesDelete, trusted((value: unknown) => {
    const input = ImageDeleteInputSchema.parse(value)
    return images.delete(input.taskId, input.localAssetId)
  }))
  ipcMain.handle(IPC_CHANNELS.browserStart, trusted((value: unknown) => {
    getCollection().start(SearchPlanSchema.parse(value))
  }))
  ipcMain.handle(IPC_CHANNELS.browserState, trusted(() => ({
    automation: getCollection().state(),
    browser: getBrowser().state(),
  })))
  ipcMain.handle(IPC_CHANNELS.browserSetBounds, trusted((value: unknown) => {
    getBrowser().setBounds(BrowserBoundsSchema.parse(value))
  }))
  ipcMain.handle(IPC_CHANNELS.browserPause, trusted(() => getCollection().pause()))
  ipcMain.handle(IPC_CHANNELS.browserResume, trusted(() => getCollection().resume()))
  ipcMain.handle(IPC_CHANNELS.browserTakeOver, trusted(() => {
    getCollection().takeOver()
    getBrowser().focus()
  }))
  ipcMain.handle(IPC_CHANNELS.browserReturnControl, trusted(() => getCollection().returnControl()))
  ipcMain.handle(IPC_CHANNELS.resultsList, trusted((value: unknown) => {
    const { taskId } = ResultsTaskInputSchema.parse(value)
    return resultList(candidates, taskId)
  }))
  ipcMain.handle(IPC_CHANNELS.resultsEdit, trusted((value: unknown) => {
    const input = ResultEditInputSchema.parse(value)
    const stored = candidates.get(input.candidateId)
    if (!stored || stored.taskId !== input.taskId) throw new Error('CANDIDATE_NOT_FOUND')
    candidates.replaceCandidate({
      ...stored.candidate,
      [input.field]: input.value,
      evidence: [...stored.candidate.evidence, {
        field: input.field,
        value: input.value,
        sourceUrl: 'https://aivoya.szyqai.com/desktop-edit',
        pageTitle: 'Aivoya Desktop 用户编辑',
        collectedAt: new Date().toISOString(),
        method: 'user_edit' as const,
        excerpt: input.value.slice(0, 500),
      }].slice(-200),
    })
    candidates.applyUserEdit(input.candidateId, input.field, input.value)
    return resultList(candidates, input.taskId)
  }))
  ipcMain.handle(IPC_CHANNELS.resultsResolveDuplicate, trusted((value: unknown) => {
    const input = DuplicateResolveInputSchema.parse(value)
    const stored = input.candidateIds.map((id) => candidates.get(id))
    if (stored.some((item) => !item || item.taskId !== input.taskId)) throw new Error('CANDIDATE_NOT_FOUND')
    if (input.decision === 'merge') {
      const survivor = stored.find((item) => item?.candidate.candidateId === input.survivorCandidateId)
      if (!survivor) throw new Error('DUPLICATE_SURVIVOR_NOT_FOUND')
      const merged = stored.reduce(
        (left, item) => item && item.candidate.candidateId !== left.candidateId
          ? mergeCandidatePayload(left, item.candidate)
          : left,
        survivor.candidate,
      )
      candidates.replaceCandidate(merged)
    }
    if (input.decision === 'merge' || input.decision === 'exclude') {
      for (const id of input.candidateIds) {
        if (id !== input.survivorCandidateId) candidates.applyUserEdit(id, 'excluded', true)
      }
    }
    candidates.saveDuplicateDecision(input.taskId, input.candidateIds, input.decision)
    return resultList(candidates, input.taskId)
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPoolList, trusted(() => ({ rows: poolRows(candidates, importMarks) })))
  ipcMain.handle(IPC_CHANNELS.leadsPoolCandidates, trusted(() => {
    // 发给导入前按可注册域合并：服务端一个域名只允许一条线索，
    // 批次内同域重复会在 commit 阶段撞唯一索引并让整批回滚。
    const stored = candidates.listAll()
    const { candidates: deduped, merged } = dedupeForImport(stored.map(({ candidate }) => candidate))
    if (merged > 0) console.warn(`[import] merged ${merged} same-domain candidates before import`)
    // 保持原有返回结构（渲染层按 StoredCandidate 消费），只替换去重后的 payload。
    const byId = new Map(deduped.map((candidate) => [candidate.candidateId, candidate]))
    return { candidates: stored.filter(({ candidate }) => byId.has(candidate.candidateId))
      .map((row) => ({ ...row, candidate: byId.get(row.candidate.candidateId)! })) }
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPoolExportCsv, trusted(async () => {
    const rows = poolRows(candidates, importMarks)
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '导出线索 CSV',
      defaultPath: `aivoya-leads-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (canceled || !filePath) return { saved: false }
    await writeFile(filePath, poolCsv(rows), 'utf8')
    return { saved: true, path: filePath }
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPreview, trusted(async (value: unknown) => {
    const input = LeadImportPreviewRequestSchema.parse(value)
    const result = await api.authenticated(() => api.leads.previewImport(input, {
      idempotencyKey: input.clientBatchId,
    }))
    // 只读比对也算“已知存在”：线上已匹配的候选先记下来，线索池标「已汇入」。
    importMarks.markImported(previewImportMarks(result.items))
    telemetry.record('import_previewed', { candidateCount: input.candidates.length, status: 'success' })
    return result
  }))
  ipcMain.handle(IPC_CHANNELS.leadsCommit, trusted(async (value: unknown) => {
    const parsed = LeadCommitIpcSchema.parse(value)
    const result = await api.authenticated(() => api.leads.commitImport(
      parsed.batchId,
      parsed.input,
      { idempotencyKey: parsed.batchId },
    ))
    importMarks.markImported(commitImportMarks(result.items))
    // 导入成功的从本地线索池清掉（含被 dedupeForImport 合并进主体的同域候选）；
    // failed 的保留在池里，用户修正后可重试。
    const committedIds = result.items.filter((item) => item.leadId !== null).map((item) => item.candidateId)
    if (committedIds.length > 0) {
      for (const candidateId of committedRemovalIds(candidates.listAll(), committedIds)) {
        candidates.remove(candidateId)
      }
    }
    telemetry.record('import_completed', {
      candidateCount: result.items.length, errorCount: result.summary.failed, status: 'success',
    })
    return result
  }))
}

function trusted<T extends readonly unknown[], R>(
  handler: (...values: T) => R,
): (event: IpcMainInvokeEvent, ...values: T) => R {
  return (event, ...values) => {
    if (!isTrustedSender(event.senderFrame?.url ?? '')) throw new Error('IPC_SENDER_FORBIDDEN')
    return handler(...values)
  }
}

function resultList(candidates: CandidateRepository, taskId: string) {
  const duplicateHistory = candidates.duplicateDecisions(taskId)
  const duplicateGroups = [...new Map(duplicateHistory.map((group) => [
    [...group.candidateIds].sort().join(':'), group,
  ])).values()]
  const latest = new Map<string, string>()
  for (const group of duplicateGroups) {
    for (const id of group.candidateIds) if (!latest.has(id)) latest.set(id, group.decision)
  }
  return {
    candidates: candidates.listByTask(taskId).map((stored) => ({
      ...stored,
      duplicateState: candidates.userEdit(stored.candidate.candidateId, 'excluded') === true
        ? 'excluded' as const
        : latest.get(stored.candidate.candidateId) === 'possible_duplicate'
          ? 'possible_duplicate' as const
          : 'unique' as const,
    })),
    duplicateGroups,
  }
}

function mergeCandidatePayload(left: LeadCandidatePayload, right: LeadCandidatePayload): LeadCandidatePayload {
  return {
    ...left,
    legalName: left.legalName ?? right.legalName,
    description: left.description ?? right.description,
    primaryDomain: left.primaryDomain ?? right.primaryDomain,
    websiteUrl: left.websiteUrl ?? right.websiteUrl,
    country: left.country ?? right.country,
    region: left.region ?? right.region,
    city: left.city ?? right.city,
    address: left.address ?? right.address,
    latitude: left.latitude ?? right.latitude,
    longitude: left.longitude ?? right.longitude,
    companyRoles: unique([...left.companyRoles, ...right.companyRoles]),
    contacts: uniqueBy([...left.contacts, ...right.contacts], ({ kind, normalizedValue }) => `${kind}:${normalizedValue}`),
    externalIdentities: uniqueBy([...left.externalIdentities, ...right.externalIdentities], ({ provider, externalId }) => `${provider}:${externalId}`),
    sources: uniqueBy([...left.sources, ...right.sources], ({ sourceId }) => sourceId),
    evidence: [...left.evidence, ...right.evidence].slice(-200),
    confidence: Math.max(left.confidence, right.confidence),
  }
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...new Map(values.map((value) => [key(value), value])).values()]
}

function configuredWebOrigin(value: string | undefined): string {
  const url = new URL(value ?? 'https://aivoya.szyqai.com')
  const localDevelopment = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !localDevelopment) throw new Error('AIVOYA_WEB_ORIGIN_FORBIDDEN')
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('AIVOYA_WEB_ORIGIN_INVALID')
  }
  return url.origin
}

function isTrustedSender(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'app:' && url.hostname === 'aivoya')
      || url.origin === 'http://127.0.0.1:3366'
  } catch {
    return false
  }
}

const poolSocialKinds = new Set(['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'tiktok', 'pinterest', 'xing'])

// 线索池聚合：所有任务的候选拍平成展示行；imported 标记来自本地导入记录（preview/commit 成功后写入）。
function poolRows(candidates: CandidateRepository, importMarks: ImportMarkRepository) {
  const importedIds = importMarks.listImportedCandidateIds()
  return candidates.listAll().map(({ candidate, updatedAt }) => ({
    candidateId: candidate.candidateId,
    displayName: candidate.displayName,
    imported: importedIds.has(candidate.candidateId),
    ...(candidate.primaryDomain ? { primaryDomain: candidate.primaryDomain } : {}),
    ...(candidate.websiteUrl ? { websiteUrl: candidate.websiteUrl } : {}),
    ...(candidate.address ? { address: candidate.address } : {}),
    ...(candidate.description ? { description: candidate.description } : {}),
    emails: unique(candidate.contacts.filter(({ kind }) => kind === 'email').map(({ value }) => value)),
    phones: unique(candidate.contacts.filter(({ kind }) => kind === 'phone').map(({ value }) => value)),
    socials: candidate.contacts.filter(({ kind }) => poolSocialKinds.has(kind)).map(({ kind, value }) => ({ kind, value })),
    providers: unique(candidate.sources.map(({ provider }) => provider)),
    sources: candidate.sources.slice(0, 100).map((source) => ({
      provider: source.provider,
      sourceUrl: source.sourceUrl,
      ...(source.pageTitle ? { pageTitle: source.pageTitle } : {}),
    })),
    updatedAt,
  }))
}

const providerLabels: Record<string, string> = {
  google_search: 'Google 搜索', google_maps: 'Google 地图', google_lens: '以图搜图',
  bing_search: 'Bing 搜索', bing_maps: 'Bing 地图', bing_visual_search: 'Bing 识图',
  official_website: '企业官网', user_edit: '人工编辑',
}

function poolCsv(rows: ReturnType<typeof poolRows>): string {
  const escape = (value: string) => `"${value.replace(/"/gu, '""')}"`
  const header = ['企业', '官网', '邮箱', '电话', '社媒', '地址', '来源', '更新时间']
  const lines = rows.map((row) => [
    row.displayName,
    row.websiteUrl ?? row.primaryDomain ?? '',
    row.emails.join(' | '),
    row.phones.join(' | '),
    row.socials.map(({ kind, value }) => `${kind}: ${value}`).join(' | '),
    row.address ?? '',
    row.providers.map((provider) => providerLabels[provider] ?? provider).join(' | '),
    row.updatedAt,
  ].map(escape).join(','))
  // BOM 让 Excel 正确识别 UTF-8 中文。
  return `\uFEFF${header.map(escape).join(',')}\n${lines.join('\n')}\n`
}
