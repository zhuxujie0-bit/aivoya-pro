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
  isCompleteLead,
  LeadAnalyzeInputSchema,
  ModelSetInputSchema,
  LinkedInMineInputSchema,
  PoolExportInputSchema,
  PoolScopeInputSchema,
  LeadCommitIpcSchema,
  OpenLeadInputSchema,
  ResultEditInputSchema,
  ResultsTaskInputSchema,
  SaveTaskPlanInputSchema,
  TaskIdInputSchema,
} from '../shared/ipc.js'
import type { DesktopApiRuntime } from './auth/desktop-api.js'
import { localGeneratePlan, localInterpret } from './planner/local-planner.js'
import { generateSearchQueries } from './planner/query-generator.js'
import { analyzeLeads } from './planner/lead-analysis.js'
import { resolveChatModel, listPublicModels } from './ai-models.js'
import { committedRemovalIds, dedupeForImport } from './storage/import-batch.js'
import { buildXlsx } from './storage/xlsx.js'
import type { TaskRepository } from './storage/task-repository.js'
import type { ImageAssetService } from './images/image-assets.js'
import type { BrowserHost } from './automation/browser-host.js'
import type { CollectionOrchestrator } from './automation/collection-orchestrator.js'
import type { CandidateRepository } from './storage/candidate-repository.js'
import type { DecisionMakerRepository } from './storage/decision-maker-repository.js'
import { buildDecisionMakers, mineTargetFor, attachEmailStatuses, collectEmailAddresses } from './linkedin/mine.js'
import { verifyEmails } from './linkedin/email-verify.js'
import { openLinkedInLoginWindow } from './linkedin/login-window.js'
import { commitImportMarks, previewImportMarks, type ImportMarkRepository } from './storage/import-mark-repository.js'
import type { SettingsRepository } from './storage/settings-repository.js'
import type { DesktopTelemetry } from './telemetry.js'
import { loginFailure } from './auth/login-failure.js'
import { createSkillRegistry } from './skills/registry.js'
import { poolColumns, tMain } from './i18n.js'
import { safeErrorCode } from './telemetry.js'
import { preferRealWebsite, realWebsite } from './extraction/maps-listing.js'
// pool-export.test 从这里取 realWebsite；合并逻辑集中在 maps-listing.ts，此处透出。
export { realWebsite }
import type { DesktopSettings } from './storage/settings-repository.js'

export function registerIpcHandlers(
  api: DesktopApiRuntime,
  tasks: TaskRepository,
  candidates: CandidateRepository,
  importMarks: ImportMarkRepository,
  decisionMakers: DecisionMakerRepository,
  settings: SettingsRepository,
  telemetry: DesktopTelemetry,
  webOrigin: string,
  images: ImageAssetService,
  getBrowser: () => BrowserHost,
  getCollection: () => CollectionOrchestrator,
  // 存量认领：升级后第一个登录的账号接管所有无归属数据（见 storage/ownership.ts）。
  claimOwnership: (userId: string) => { tasks: number; candidates: number; importMarks: number },
): void {
  // 当前登录账号，本地库的归属边界。未登录返回 ''，对应「一条也看不到」——
  // 绝不抛异常：未登录启动是 recovery.spec.ts 锁定的契约，抛了会崩在启动路径上。
  const owner = (): string => {
    const state = api.session.state()
    return state.signedIn ? state.principal.user.id : ''
  }
  // 采集技能注册表：目前是内置静态清单，之后换成目录发现，此处不用改。
  const skills = createSkillRegistry()
  ipcMain.handle(IPC_CHANNELS.appGetVersion, trusted(() => app.getVersion()))
  ipcMain.handle(IPC_CHANNELS.appOpenLead, trusted(async (value: unknown) => {
    const { leadId } = OpenLeadInputSchema.parse(value)
    const origin = configuredWebOrigin(webOrigin)
    await shell.openExternal(`${origin}/leads?leadId=${encodeURIComponent(leadId)}`)
  }))
  ipcMain.handle(IPC_CHANNELS.authState, trusted(() => api.session.state()))
  ipcMain.handle(IPC_CHANNELS.authLogin, trusted(async (value: unknown) => {
    try {
      // parse 必须在 try 内：校验错误此前直接冒泡出 handler，
      // 渲染层只能显示兜底的“暂时无法连接”，把输入问题伪装成网络故障。
      const input = DesktopAuthLoginInputSchema.parse(value)
      const state = await api.session.login(input)
      if (state.signedIn) {
        // 只在登录成功后才摘：登录失败（比如密码打错）不该顺手把正在跑的采集暂停掉。
        // 不摘的话 B 的窗口里会继续渲染 A 的实时 Google 搜索，
        // ImageTransfer 通过 getActivePlan() 还能拿到 A 的计划去传 A 的产品图。
        getCollection().detachForAccountSwitch()
        const claimed = claimOwnership(state.principal.user.id)
        if (claimed.tasks > 0 || claimed.candidates > 0) {
          console.warn(`[ownership] claimed ${claimed.tasks} tasks / ${claimed.candidates} candidates / ${claimed.importMarks} marks`)
        }
        // 认领完再泵队列：这个账号排队中的任务要立刻接着跑，
        // 而不是等 BrowserPane 上报 bounds 时被顺带带起来。
        getCollection().restoreQueue()
      }
      telemetry.record('login_completed', { status: 'success' })
      return { ok: true as const, state }
    } catch (error) {
      // 只记 status:'failed' 时排查登录问题得靠手动 curl 才能分清是网络不通还是密码错。
      // 带上失败码（loginFailure 已经把它归好类了），一眼可辨。
      const failure = loginFailure(error)
      console.warn(`[auth] 登录失败 code=${failure.code}`)
      telemetry.record('login_completed', { status: 'failed', errorCode: safeErrorCode(failure.code) })
      return failure
    }
  }))
  ipcMain.handle(IPC_CHANNELS.authLogout, trusted(async () => {
    getCollection().detachForAccountSwitch()
    await api.session.logout()
  }))
  ipcMain.handle(IPC_CHANNELS.settingsGet, trusted(() => settings.get()))
  ipcMain.handle(IPC_CHANNELS.settingsSave, trusted((value: unknown) => settings.save(DesktopSettingsSchema.parse(value))))
  ipcMain.handle(IPC_CHANNELS.settingsClearData, trusted(async (value: unknown) => {
    ClearLocalDataInputSchema.parse(value)
    getCollection().pause()
    // 只清当前账号的任务，图片素材也只删这些任务的目录——
    // 此前是 images.clearAll() 把整个 task-assets 根目录 rm 掉。
    const result = settings.clearLocalDiscoveryData(owner())
    await images.clearTasks(result.taskIds)
    return { deletedTasks: result.deletedTasks }
  }))
  // 内置多模型：列出可选模型 + 当前选中；set 把选择写进设置（modelId），供全部 AI 功能使用。
  ipcMain.handle(IPC_CHANNELS.modelsList, trusted(() => listPublicModels(settings)))
  ipcMain.handle(IPC_CHANNELS.modelsSet, trusted((value: unknown) => {
    const { id } = ModelSetInputSchema.parse(value)
    settings.save({ ...settings.get(), modelId: id })
    return listPublicModels(settings)
  }))
  // —— 领英决策人挖掘 ——
  // 用户手动逐条发起、只读：进公司 People 页抓负责人 → 按目标岗位筛 → 推导（未验证）邮箱 → 落库。
  // 采集正在占用同一个浏览器视图时不能挖，先让用户等采集停。
  const collectionBusy = (): boolean => {
    const state = getCollection().state()
    return state.status === 'running' || state.phase === 'searching' || state.phase === 'enriching'
  }
  ipcMain.handle(IPC_CHANNELS.linkedinStatus, trusted(() => ({ browserBusy: collectionBusy() })))
  ipcMain.handle(IPC_CHANNELS.linkedinTargets, trusted(() => {
    const who = owner()
    const targets = candidates.listAll(who).flatMap(({ candidate }) => {
      const target = mineTargetFor({
        candidateId: candidate.candidateId,
        ...(candidate.primaryDomain ? { primaryDomain: candidate.primaryDomain } : {}),
        ...(candidate.websiteUrl ? { websiteUrl: candidate.websiteUrl } : {}),
        contacts: candidate.contacts.map(({ kind, value }) => ({ kind, value })),
      })
      if (!target) return []
      return [{
        candidateId: candidate.candidateId,
        displayName: candidate.displayName,
        peopleUrl: target.peopleUrl,
        domain: target.domain,
        minedCount: decisionMakers.listForCandidate(candidate.candidateId, who).length,
      }]
    })
    return { targets }
  }))
  ipcMain.handle(IPC_CHANNELS.linkedinDecisionMakers, trusted(() => ({
    decisionMakers: decisionMakers.listForOwner(owner()),
  })))
  ipcMain.handle(IPC_CHANNELS.linkedinMine, trusted(async (value: unknown) => {
    const { candidateId } = LinkedInMineInputSchema.parse(value)
    const who = owner()
    // 用 listAll(who) 兼作归属校验：只能挖自己账号名下的候选。
    const row = candidates.listAll(who).find((item) => item.candidate.candidateId === candidateId)
    if (!row) return { status: 'not_mineable' as const, peopleFound: 0, decisionMakers: [] }
    const candidate = row.candidate
    const target = mineTargetFor({
      candidateId: candidate.candidateId,
      ...(candidate.primaryDomain ? { primaryDomain: candidate.primaryDomain } : {}),
      ...(candidate.websiteUrl ? { websiteUrl: candidate.websiteUrl } : {}),
      contacts: candidate.contacts.map(({ kind, value }) => ({ kind, value })),
    })
    if (!target) return { status: 'not_mineable' as const, peopleFound: 0, decisionMakers: [] }
    if (collectionBusy()) return { status: 'browser_busy' as const, peopleFound: 0, decisionMakers: [] }
    try {
      const result = await getBrowser().linkedinPeople(target.peopleUrl)
      // 安全挑战/验证码：拿不到名单，但不是「没登录」，单独提示用户在浏览器里过验证。
      if (result.challenge) return { status: 'challenge' as const, peopleFound: result.people.length, decisionMakers: [] }
      // 未登录：给 authwall 而不是员工列表。提示用户先在右侧浏览器登录领英。
      if (!result.loggedIn) return { status: 'login_required' as const, peopleFound: 0, decisionMakers: [] }
      const makers = buildDecisionMakers(candidateId, result.people, target.domain)
      // 推导邮箱做 SMTP 级验证（尽力而为：服务慢/挂也不打断，验证不了就留 unknown）。
      const statuses = await verifyEmails(collectEmailAddresses(makers))
      const verified = attachEmailStatuses(makers, statuses)
      decisionMakers.replaceForCandidate(candidateId, who, verified)
      return {
        status: 'ok' as const,
        peopleFound: result.people.length,
        decisionMakers: decisionMakers.listForCandidate(candidateId, who),
      }
    } catch (error) {
      return {
        status: 'failed' as const,
        peopleFound: 0,
        decisionMakers: [],
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }))
  ipcMain.handle(IPC_CHANNELS.linkedinOpenLogin, trusted(() => {
    // 弹独立登录窗口（同一持久会话分区），支持密码 + Google/Apple SSO;不动内嵌采集浏览器。
    openLinkedInLoginWindow()
  }))
  // 领英页把同一个原生浏览器显示到右侧槽位；只设 bounds/可见性，绝不 browserReady/泵队列，
  // 否则在领英页停留时会顺手把排队中的采集任务启动起来、抢走这个浏览器。
  ipcMain.handle(IPC_CHANNELS.browserShowStandalone, trusted((value: unknown) => {
    const { planId: _planId, ...bounds } = BrowserBoundsSchema.parse(value)
    void _planId
    getBrowser().setBounds(bounds)
  }))
  ipcMain.handle(IPC_CHANNELS.plannerInterpret, trusted(async (value: unknown) => {
    const request = InterpretDraftRequestSchema.parse(value)
    if (!(await api.session.state()).signedIn) return localInterpret(request)
    return api.authenticated(() => api.leads.interpretDraft(request))
  }))
  ipcMain.handle(IPC_CHANNELS.plannerGenerate, trusted(async (value: unknown) => {
    const request = GenerateSearchPlanRequestSchema.parse(value)
    // 计划生成始终走本地，已登录也不调服务端 LLM：服务端 prompt 规则曾与本地不一致
    // （把坐标编进检索式导致地图搜索定位错误）。用当前选中的模型把中文产品词
    // 转成面向企业的英文检索式；没配 key 或调用失败时回落到原始输入。
    const model = resolveChatModel(settings)
    const queries = model.apiKey ? await generateSearchQueries(request.draft, model) : null
    return localGeneratePlan(request, queries ?? undefined)
  }))
  ipcMain.handle(IPC_CHANNELS.tasksList, trusted(() => tasks.list(owner(), 500)))
  ipcMain.handle(IPC_CHANNELS.tasksSavePlan, trusted((value: unknown) => {
    const input = SaveTaskPlanInputSchema.parse(value)
    const existing = tasks.get(input.taskId)
    const task = existing ?? tasks.createDraft(input.draft, owner(), input.taskId)
    if (existing && JSON.stringify(existing.draft) !== JSON.stringify(input.draft)) {
      throw new Error('TASK_DRAFT_CHANGED')
    }
    tasks.savePlan(task.id, input.plan)
    if (tasks.get(task.id)?.status === 'draft') tasks.transition(task.id, 'ready')
    telemetry.record('plan_confirmed', { taskStatus: 'ready', sourceCount: input.plan.tasks.length })
    return tasks.get(task.id)
  }))
  ipcMain.handle(IPC_CHANNELS.tasksEnqueuePlan, trusted((value: unknown) => {
    const input = SaveTaskPlanInputSchema.parse(value)
    const result = getCollection().enqueuePlan(input.draft, input.plan)
    telemetry.record('plan_confirmed', {
      taskStatus: result.disposition === 'active' ? 'running' : 'queued',
      sourceCount: input.plan.tasks.length,
    })
    return { ...result, activePlanId: result.activePlanId ?? null }
  }))
  ipcMain.handle(IPC_CHANNELS.tasksQueueState, trusted(() => queueState(getCollection())))
  ipcMain.handle(IPC_CHANNELS.tasksCancel, trusted((value: unknown) => {
    const { taskId } = TaskIdInputSchema.parse(value)
    return queueState(getCollection(), getCollection().cancelTask(taskId))
  }))
  ipcMain.handle(IPC_CHANNELS.tasksResume, trusted((value: unknown) => {
    const { taskId } = TaskIdInputSchema.parse(value)
    return queueState(getCollection(), getCollection().resumeTask(taskId))
  }))
  ipcMain.handle(IPC_CHANNELS.imagesPick, trusted(async (value: unknown) => {
    const input = ImagePickInputSchema.parse(value)
    const selection = await dialog.showOpenDialog({
      title: tMain(settings.get().locale, 'dialog.pickImages.title'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: tMain(settings.get().locale, 'dialog.pickImages.filter'), extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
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
    const { planId, ...bounds } = BrowserBoundsSchema.parse(value)
    const collection = getCollection()
    const visible = bounds.width > 0 && bounds.height > 0
    // 旧 pane 的正尺寸不能启动新 plan；但零尺寸 cleanup 必须始终生效，
    // 否则在 A→B 晋升窗口切到任务页时，原生 BrowserView 会盖在新页面上。
    if (visible && planId && collection.activePlan()?.id !== planId) return
    getBrowser().setBounds(bounds)
    if (visible) collection.browserReady(planId)
  }))
  ipcMain.handle(IPC_CHANNELS.browserPause, trusted((value: unknown) => {
    const collection = activeCollectionControl(getCollection(), value)
    collection.pause()
  }))
  ipcMain.handle(IPC_CHANNELS.browserResume, trusted((value: unknown) => {
    const collection = activeCollectionControl(getCollection(), value)
    collection.resume()
  }))
  ipcMain.handle(IPC_CHANNELS.browserTakeOver, trusted((value: unknown) => {
    const collection = activeCollectionControl(getCollection(), value)
    collection.takeOver()
    getBrowser().focus()
  }))
  ipcMain.handle(IPC_CHANNELS.browserReturnControl, trusted((value: unknown) => {
    activeCollectionControl(getCollection(), value).returnControl()
  }))
  ipcMain.handle(IPC_CHANNELS.browserSkipTask, trusted((value: unknown) => {
    activeCollectionControl(getCollection(), value).skipActiveTask()
  }))
  ipcMain.handle(IPC_CHANNELS.browserCancel, trusted((value: unknown) => {
    activeCollectionControl(getCollection(), value).cancel()
  }))
  // 结果视图按 taskId 寻址，id 由渲染层带上来。归属边界建在枚举上，但这三个通道
  // 会顺着 taskId 读出整批候选和去重分组，等于一个可枚举出口——在入口挡一次。
  const assertOwnedTask = (taskId: string): void => {
    if (tasks.ownerOf(taskId) !== owner()) throw new Error('TASK_NOT_FOUND')
  }
  ipcMain.handle(IPC_CHANNELS.resultsList, trusted((value: unknown) => {
    const { taskId } = ResultsTaskInputSchema.parse(value)
    assertOwnedTask(taskId)
    return resultList(candidates, taskId)
  }))
  ipcMain.handle(IPC_CHANNELS.resultsEdit, trusted((value: unknown) => {
    const input = ResultEditInputSchema.parse(value)
    assertOwnedTask(input.taskId)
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
    assertOwnedTask(input.taskId)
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
  ipcMain.handle(IPC_CHANNELS.skillsList, trusted(() => ({ skills: skills.list() })))
  ipcMain.handle(IPC_CHANNELS.leadsPoolList, trusted(() => poolView(tasks, candidates, importMarks, owner(), settings.get().locale)))
  ipcMain.handle(IPC_CHANNELS.leadsPoolCandidates, trusted((value: unknown) => {
    const { taskId } = PoolScopeInputSchema.parse(value ?? {})
    // 发给导入前按可注册域合并：服务端一个域名只允许一条线索，
    // 批次内同域重复会在 commit 阶段撞唯一索引并让整批回滚。
    const excluded = candidates.excludedIds(owner())
    const stored = scopedCandidates(candidates, owner(), taskId)
      .filter(({ candidate }) => !excluded.has(candidate.candidateId))
    const { candidates: deduped, merged } = dedupeForImport(stored.map(({ candidate }) => candidate))
    if (merged > 0) console.warn(`[import] merged ${merged} same-domain candidates before import`)
    // 保持原有返回结构（渲染层按 StoredCandidate 消费），只替换去重后的 payload。
    const byId = new Map(deduped.map((candidate) => [candidate.candidateId, candidate]))
    return { candidates: stored.filter(({ candidate }) => byId.has(candidate.candidateId))
      .map((row) => ({ ...row, candidate: byId.get(row.candidate.candidateId)! })) }
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPoolAnalyze, trusted(async (value: unknown) => {
    const { taskId } = LeadAnalyzeInputSchema.parse(value)
    const model = resolveChatModel(settings)
    if (!model.apiKey) return { report: null }
    const excluded = candidates.excludedIds(owner())
    const list = scopedCandidates(candidates, owner(), taskId)
      .filter(({ candidate }) => !excluded.has(candidate.candidateId))
      .map(({ candidate }) => candidate)
    const query = tasks.get(taskId)?.draft.originalInput ?? ''
    const report = await analyzeLeads({ query, locale: settings.get().locale, candidates: list }, model)
    return { report }
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPoolExportCsv, trusted(async (value: unknown) => {
    const { emailOnly, completeOnly, taskId } = PoolExportInputSchema.parse(value)
    const view = poolView(tasks, candidates, importMarks, owner(), settings.get().locale, taskId)
    const rows = exportableRows(view.rows, emailOnly, completeOnly ?? false)
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: tMain(settings.get().locale, 'dialog.exportCsv.title'),
      defaultPath: `aivoya-leads-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (canceled || !filePath) return { saved: false }
    await writeFile(filePath, poolCsv(rows, batchLabelMap(view.batches), settings.get().locale), 'utf8')
    return { saved: true, path: filePath, rowCount: rows.length }
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPoolExportExcel, trusted(async (value: unknown) => {
    const { emailOnly, completeOnly, taskId } = PoolExportInputSchema.parse(value)
    const view = poolView(tasks, candidates, importMarks, owner(), settings.get().locale, taskId)
    const rows = exportableRows(view.rows, emailOnly, completeOnly ?? false)
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: tMain(settings.get().locale, 'dialog.exportExcel.title'),
      defaultPath: `aivoya-leads-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    })
    if (canceled || !filePath) return { saved: false }
    await writeFile(filePath, buildXlsx(poolSheet(rows, batchLabelMap(view.batches), settings.get().locale)))
    return { saved: true, path: filePath, rowCount: rows.length }
  }))
  ipcMain.handle(IPC_CHANNELS.leadsPreview, trusted(async (value: unknown) => {
    const input = LeadImportPreviewRequestSchema.parse(value)
    const result = await api.authenticated(() => api.leads.previewImport(input, {
      idempotencyKey: input.clientBatchId,
    }))
    // 只读比对也算“已知存在”：线上已匹配的候选先记下来，线索池标「已汇入」。
    importMarks.markImported(owner(), previewImportMarks(result.items))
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
    importMarks.markImported(owner(), commitImportMarks(result.items))
    // 导入成功的从本地线索池清掉（含被 dedupeForImport 合并进主体的同域候选）；
    // failed 的保留在池里，用户修正后可重试。
    const committedIds = result.items.filter((item) => item.leadId !== null).map((item) => item.candidateId)
    if (committedIds.length > 0) {
      for (const candidateId of committedRemovalIds(candidates.listAll(owner()), committedIds)) {
        candidates.remove(candidateId)
      }
    }
    telemetry.record('import_completed', {
      candidateCount: result.items.length, errorCount: result.summary.failed, status: 'success',
    })
    return result
  }))
}

function activeCollectionControl(
  collection: CollectionOrchestrator,
  value: unknown,
): CollectionOrchestrator {
  if (value === undefined) return collection
  const { taskId } = TaskIdInputSchema.parse(value)
  if (collection.activePlan()?.id !== taskId) throw new Error('COLLECTION_PLAN_STALE')
  return collection
}

function queueState(
  collection: CollectionOrchestrator,
  snapshot = collection.queueSnapshot(),
) {
  return {
    activePlanId: snapshot.activePlanId ?? null,
    queued: snapshot.queued,
  }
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
    // 与 mergeCandidates 同一个坑，同一份逻辑：先按「真官网压过地图链接」选出该留的那条
    // （preferRealWebsite），再兜底成可打开的地址（realWebsite：地图链接→域名首页）。
    websiteUrl: realWebsite(
      preferRealWebsite(left.websiteUrl, right.websiteUrl),
      left.primaryDomain ?? right.primaryDomain,
    ),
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

/** 线索池取数：按登录账号收窄，可再按采集批次（taskId）收窄。 */
function scopedCandidates(candidates: CandidateRepository, owner: string, taskId?: string) {
  const all = candidates.listAll(owner)
  return taskId ? all.filter((row) => row.taskId === taskId) : all
}

// 线索池聚合：候选拍平成展示行；imported 标记来自本地导入记录（preview/commit 成功后写入）。
// 同时给出批次清单——此前线索池是一张纯扁平表，采完就融进历史，
// 用户分不出「这次找到的」是哪些。批次标签用当时输入的搜索词 + 任务创建时间。
export function poolView(
  tasks: TaskRepository,
  candidates: CandidateRepository,
  importMarks: ImportMarkRepository,
  owner: string,
  locale: DesktopSettings['locale'],
  taskId?: string,
) {
  const importedIds = importMarks.listImportedCandidateIds(owner)
  // 只查一次库：线索池每 5 秒轮询一次，每次 listAll 都要把几百条候选逐条 zod 解析，
  // 为了算批次再查第二遍是白花的钱。
  // 被排除的候选（去重落败方、相关性判为非目标）不进线索池，也不该被导入。
  const excluded = candidates.excludedIds(owner)
  // 线索池只收「有可用邮箱」的线索：没有邮箱=不可达，用户要求一律不进池。
  // 新采集已在富化阶段删掉无邮箱候选；这里再兜一道，让历史遗留的无邮箱数据也不显示、
  // 不计数、不导出、不导入。判定与列表口径一致：排除隐私/占位类非线索邮箱后仍要有剩。
  const hasLeadEmail = (candidate: LeadCandidatePayload): boolean => candidate.contacts.some(
    ({ kind, normalizedValue, value }) => kind === 'email' && !isNonLeadEmail(normalizedValue || value),
  )
  const all = candidates.listAll(owner).filter(
    ({ candidate }) => !excluded.has(candidate.candidateId) && hasLeadEmail(candidate),
  )
  const scoped = taskId ? all.filter((row) => row.taskId === taskId) : all
  const rows = scoped.map(({ candidate, updatedAt, taskId: sourceTaskId }) => ({
    candidateId: candidate.candidateId,
    taskId: sourceTaskId,
    displayName: candidate.displayName,
    imported: importedIds.has(candidate.candidateId),
    ...(candidate.primaryDomain ? { primaryDomain: candidate.primaryDomain } : {}),
    // 出口处兜底：库里已经存着的地图链接（本次修复之前采的）也要纠正，
    // 否则用户点「打开官网」跳到 Google 地图——按钮名字直接是假的。
    ...(realWebsite(candidate.websiteUrl, candidate.primaryDomain)
      ? { websiteUrl: realWebsite(candidate.websiteUrl, candidate.primaryDomain)! } : {}),
    ...(candidate.address ? { address: candidate.address } : {}),
    ...(candidate.country ? { country: candidate.country } : {}),
    ...(candidate.region ? { region: candidate.region } : {}),
    ...(candidate.city ? { city: candidate.city } : {}),
    ...(candidate.description ? { description: candidate.description } : {}),
    // 邮箱剔掉「不是线索」的那类：隐私声明、法务、政府举报、Shopify 默认占位地址。
    // 它们在官网上到处都是，但发过去没有任何意义，还会拉低整批数据的可信度。
    emails: unique(candidate.contacts
      .filter(({ kind }) => kind === 'email')
      .map(({ normalizedValue, value }) => normalizedValue || value)
      .filter((email) => !isNonLeadEmail(email))),
    // 电话导出归一后的 E.164，不是页面原文——原文里混着价格、编号、多段拼接，
    // 直接进 Excel 就是 "310.00 (61" 这种。
    phones: unique(candidate.contacts
      .filter(({ kind }) => kind === 'phone')
      .map(({ normalizedValue, value }) => normalizedValue || value)),
    socials: candidate.contacts.filter(({ kind }) => poolSocialKinds.has(kind)).map(({ kind, value }) => ({ kind, value })),
    providers: unique(candidate.sources.map(({ provider }) => provider)),
    sources: candidate.sources.slice(0, 100).map((source) => ({
      provider: source.provider,
      sourceUrl: source.sourceUrl,
      ...(source.pageTitle ? { pageTitle: source.pageTitle } : {}),
    })),
    updatedAt,
  }))
  // 优先输出高价值线索：按「联系方式完整度 + 资料丰富度」打分降序，分数相同保持最新在前
  // （scoped 已按 updated_at DESC，V8 sort 稳定，同分不会打乱时间序）。
  // 都是有邮箱的线索，这里比的是「谁更好触达、资料更全」。
  const qualityScore = (row: typeof rows[number]): number =>
    Math.min(row.emails.length, 3) * 2
    + (row.phones.length > 0 ? 2 : 0)
    + (row.websiteUrl ? 2 : 0)
    + (row.socials.length > 0 ? 1 : 0)
    + (row.description ? 1 : 0)
    + (row.country || row.city ? 1 : 0)
  const ranked = [...rows].sort((left, right) => qualityScore(right) - qualityScore(left))
  // 批次列表始终覆盖该账号的全部候选，不受当前筛选影响——否则筛进某一批之后
  // 下拉里只剩这一项，用户就切不回「全部」了。
  return { rows: ranked, batches: poolBatches(tasks, all, locale) }
}

/**
 * 真正能当「官网」打开的地址。
 * 地图渠道的 websiteUrl 是 Google 地图商家详情页——已知域名时换成域名首页，
 * 不知道就返回 undefined（宁可不给链接，也不能把用户送去 Google 地图）。
 * 实现在 maps-listing.ts，与 orchestrator 合并逻辑同源。
 */
function poolBatches(tasks: TaskRepository, all: readonly { taskId: string }[], locale: DesktopSettings['locale']) {
  const counts = new Map<string, number>()
  for (const { taskId } of all) counts.set(taskId, (counts.get(taskId) ?? 0) + 1)
  return [...counts.entries()]
    .flatMap(([taskId, count]) => {
      const task = tasks.get(taskId)
      if (!task) return []
      return [{
        taskId,
        label: task.draft.originalInput.trim() || tMain(locale, 'task.untitled'),
        collectedAt: task.createdAt,
        count,
      }]
    })
    .sort((left, right) => right.collectedAt.localeCompare(left.collectedAt))
}

const providerLabels: Record<string, string> = {
  google_search: '网页搜索', google_maps: '地图', google_lens: '以图找客户',
  bing_search: '网页搜索（备用）', bing_maps: '地图（备用）', bing_visual_search: '以图找客户（备用）',
  official_website: '企业官网', user_edit: '人工编辑',
}

/**
 * 「不是线索」的邮箱：官网上随处可见，但发过去毫无意义。
 * 全部取自真实采集数据（2026-09-01 那轮 151 条里有 6 条这种）：
 *   privacy@thermacell.net       隐私声明邮箱
 *   p65.questions@oehha.ca.gov   加州 Prop 65 政府信箱（美国日化/园艺站必挂）
 *   spam@uce.gov                 FTC 垃圾邮件举报地址
 *   contact@yourstore.com        Shopify 建站默认占位地址
 */
const NON_LEAD_LOCAL_PARTS = /^(privacy|noreply|no-reply|donotreply|abuse|postmaster|webmaster|hostmaster|dmca|legal|unsubscribe|spam|p65|prop65|proposition65)\b/u
const NON_LEAD_DOMAINS = /(^|\.)(gov|mil)$|(^|\.)(yourstore\.com|example\.(com|org)|sentry\.io|wixpress\.com|myshopify\.com)$/u

export function isNonLeadEmail(email: string): boolean {
  const [local, domain] = email.toLowerCase().split('@')
  if (!local || !domain) return true
  return NON_LEAD_LOCAL_PARTS.test(local) || NON_LEAD_DOMAINS.test(domain)
}

/**
 * 导出前的第一道清洗：没有邮箱的线索发不了开发信，
 * 带出去只会让 Excel 和线上客户库里堆满死数据。只有电话不算数——进不了邮件触达流程。
 * completeOnly 是更严的一档：只留「四要素齐全」（公司名+邮箱+电话+地址）的线索，
 * 它比 emailOnly 更窄，开启后 emailOnly 不再单独起作用。
 */
export function exportableRows<T extends { emails: readonly string[] }>(
  rows: readonly T[],
  emailOnly: boolean,
  completeOnly = false,
): T[] {
  if (completeOnly) return rows.filter((row) => isCompleteLead(row))
  return emailOnly ? rows.filter((row) => row.emails.length > 0) : [...rows]
}


type PoolRow = ReturnType<typeof poolView>['rows'][number]
type BatchLabels = ReadonlyMap<string, string>

/** 批次标签查表：导出时把 taskId 换成用户当时输入的搜索词 + 时间。 */
function batchLabelMap(batches: ReturnType<typeof poolView>['batches']): BatchLabels {
  return new Map(batches.map((batch) => [
    batch.taskId,
    `${batch.label} · ${batch.collectedAt.slice(0, 16).replace('T', ' ')}`,
  ]))
}

function poolCells(row: PoolRow, batchLabels: BatchLabels): string[] {
  return [
    row.displayName,
    row.websiteUrl ?? row.primaryDomain ?? '',
    row.emails.join(' | '),
    row.phones.join(' | '),
    row.socials.map(({ kind, value }) => `${kind}: ${value}`).join(' | '),
    row.address ?? '',
    row.providers.map((provider) => providerLabels[provider] ?? provider).join(' | '),
    // 导出的表格离开应用之后还要被人读，「这批是哪次搜出来的」必须写在文件里。
    batchLabels.get(row.taskId) ?? '',
    row.updatedAt,
  ]
}

function poolSheet(rows: readonly PoolRow[], batchLabels: BatchLabels, locale: DesktopSettings['locale']) {
  return {
    sheetName: locale === 'zh-CN' ? 'Aivoya 线索' : 'Aivoya leads',
    header: [...poolColumns(locale)],
    rows: rows.map((row) => poolCells(row, batchLabels)),
  }
}

function poolCsv(rows: readonly PoolRow[], batchLabels: BatchLabels, locale: DesktopSettings['locale']): string {
  const escape = (value: string) => `"${value.replace(/"/gu, '""')}"`
  const lines = rows.map((row) => poolCells(row, batchLabels).map(escape).join(','))
  // BOM 让 Excel 正确识别 UTF-8 中文。
  return `\uFEFF${poolColumns(locale).map(escape).join(',')}\n${lines.join('\n')}\n`
}
