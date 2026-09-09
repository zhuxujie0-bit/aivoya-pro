import { z } from 'zod'
import { DesktopLoginRequestSchema, type DesktopLoginRequest } from '@aivoya/contracts/desktop-auth'
import { MeResponseSchema } from '@aivoya/contracts/auth/session'
import {
  LeadImportCommitRequestSchema,
  type LeadImportCommitRequest,
  type LeadImportCommitResponse,
  type LeadImportPreviewRequest,
  type LeadImportPreviewResponse,
} from '@aivoya/contracts/lead-import'
import {
  SearchImageSchema,
  SearchPlanSchema,
  TaskDraftSchema,
  type GenerateSearchPlanRequest,
  type InterpretDraftRequest,
  type InterpretDraftResponse,
  type SearchPlan,
  type SearchImage,
  type TaskDraft,
} from '@aivoya/contracts/lead-search'
import { CollectionTaskSchema, StoredCandidateSchema } from './models.js'
import { SkillListSchema } from './skills.js'

export const IPC_CHANNELS = {
  appGetVersion: 'app:get-version',
  appOpenLead: 'app:open-lead',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  settingsClearData: 'settings:clear-data',
  authState: 'auth:state',
  authLogin: 'auth:login',
  authLogout: 'auth:logout',
  plannerInterpret: 'planner:interpret',
  plannerGenerate: 'planner:generate',
  tasksList: 'tasks:list',
  tasksSavePlan: 'tasks:save-plan',
  tasksEnqueuePlan: 'tasks:enqueue-plan',
  tasksQueueState: 'tasks:queue-state',
  tasksCancel: 'tasks:cancel',
  tasksResume: 'tasks:resume',
  imagesPick: 'images:pick',
  imagesDelete: 'images:delete',
  browserSetBounds: 'browser:set-bounds',
  browserStart: 'browser:start',
  browserState: 'browser:state',
  browserPause: 'browser:pause',
  browserResume: 'browser:resume',
  browserTakeOver: 'browser:take-over',
  browserReturnControl: 'browser:return-control',
  browserSkipTask: 'browser:skip-task',
  browserCancel: 'browser:cancel',
  resultsList: 'results:list',
  resultsEdit: 'results:edit',
  resultsResolveDuplicate: 'results:resolve-duplicate',
  leadsPreview: 'leads:preview',
  leadsCommit: 'leads:commit',
  leadsPoolList: 'leads-pool:list',
  leadsPoolCandidates: 'leads-pool:candidates',
  leadsPoolAnalyze: 'leads-pool:analyze',
  leadsPoolExportCsv: 'leads-pool:export-csv',
  leadsPoolExportExcel: 'leads-pool:export-excel',
  modelsList: 'models:list',
  modelsSet: 'models:set',
  linkedinStatus: 'linkedin:status',
  linkedinTargets: 'linkedin:targets',
  linkedinMine: 'linkedin:mine',
  linkedinDecisionMakers: 'linkedin:decision-makers',
  linkedinOpenLogin: 'linkedin:open-login',
  // 领英页把同一个原生浏览器视图显示在右侧槽位（不经采集编排、不泵队列）。
  browserShowStandalone: 'browser:show-standalone',
  skillsList: 'skills:list',
} as const

export const DesktopSettingsSchema = z.object({
  analyticsEnabled: z.boolean(),
  notificationSound: z.boolean(),
  locale: z.enum(['zh-CN', 'en-US']),
  // 可选：DeepSeek API Key，用于 AI 清洗候选企业数据（公司名规范化、业务简介、主联系方式）。
  deepseekApiKey: z.string().max(200).optional(),
  // 内置多模型：当前选中的模型 id（见 main/ai-models.ts CHAT_MODELS）；缺省用默认 DeepSeek。
  modelId: z.string().max(60).optional(),
}).strict()

// 内置多模型选择：给渲染进程的公开清单（绝不含 apiKey）+ 选择输入。
export const ModelOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  provider: z.string(),
  note: z.string().optional(),
  // false = 未配置 key，选择器里禁用并提示「待配置」。
  configured: z.boolean(),
}).strict()
export const ModelListResultSchema = z.object({
  models: z.array(ModelOptionSchema).max(50),
  currentId: z.string(),
}).strict()
export const ModelSetInputSchema = z.object({ id: z.string().max(60) }).strict()

// 领英决策人挖掘。targets = 线索池里「带公司领英链接 + 有域名」因而可挖的线索；
// mine 进 People 页只读抓取、按目标岗位筛人、推导（未验证）邮箱后落库。
export const LinkedInTargetSchema = z.object({
  candidateId: z.string(),
  displayName: z.string(),
  peopleUrl: z.string(),
  domain: z.string(),
  // 已挖到并落库的决策人数量（0 = 尚未挖）。
  minedCount: z.number().int().nonnegative(),
}).strict()
export const LinkedInTargetListSchema = z.object({
  targets: z.array(LinkedInTargetSchema).max(500),
}).strict()

export const LinkedInEmailStatusSchema = z.enum(['valid', 'catch_all', 'invalid', 'unknown'])
export const LinkedInEmailSchema = z.object({
  address: z.string(),
  status: LinkedInEmailStatusSchema,
}).strict()

export const LinkedInDecisionMakerSchema = z.object({
  id: z.string(),
  candidateId: z.string(),
  name: z.string(),
  title: z.string(),
  roleLabel: z.string(),
  linkedinProfileUrl: z.string().optional(),
  // 推导邮箱 + 验证状态：valid=SMTP 可投递（真有效）；catch_all=全收域，存疑；
  // invalid=不可投递；unknown=未验证/验证超时。只有 valid 才算真有效邮箱。
  emails: z.array(LinkedInEmailSchema),
  derivedFromDomain: z.string(),
  createdAt: z.string(),
}).strict()

export const LinkedInStatusSchema = z.object({
  // 采集正在占用浏览器时不能同时去 LinkedIn（同一个 WebContentsView）。
  browserBusy: z.boolean(),
}).strict()

export const LinkedInMineInputSchema = z.object({ candidateId: z.string().uuid() }).strict()

export const LinkedInMineResultSchema = z.object({
  status: z.enum(['ok', 'login_required', 'challenge', 'not_mineable', 'browser_busy', 'failed']),
  peopleFound: z.number().int().nonnegative(),
  decisionMakers: z.array(LinkedInDecisionMakerSchema).max(500),
  message: z.string().optional(),
}).strict()

export const LinkedInDecisionMakerListSchema = z.object({
  decisionMakers: z.array(LinkedInDecisionMakerSchema).max(2000),
}).strict()

export type LinkedInTarget = z.infer<typeof LinkedInTargetSchema>
export type LinkedInDecisionMaker = z.infer<typeof LinkedInDecisionMakerSchema>
export type LinkedInEmail = z.infer<typeof LinkedInEmailSchema>
export type LinkedInEmailStatus = z.infer<typeof LinkedInEmailStatusSchema>
export type LinkedInMineResult = z.infer<typeof LinkedInMineResultSchema>

// 危险操作要求用户手打确认短语。英文界面下让人打中文是不可用的，
// 所以两种语言的短语都得认——校验的意义在于「必须手打」，不在于打的是哪国字。
export const CLEAR_DATA_PHRASES = ['删除本地数据', 'DELETE LOCAL DATA'] as const
export const ClearLocalDataInputSchema = z.object({ confirmation: z.enum(CLEAR_DATA_PHRASES) }).strict()

export const CandidateDuplicateStateSchema = z.enum(['unique', 'possible_duplicate', 'excluded'])
export const ReviewCandidateSchema = StoredCandidateSchema.extend({
  duplicateState: CandidateDuplicateStateSchema,
}).strict()

export const DuplicateGroupSchema = z.object({
  id: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(2).max(20),
  decision: z.enum(['possible_duplicate', 'merge', 'keep_both', 'exclude']),
  decidedAt: z.string().datetime({ offset: true }),
}).strict()

export const ResultListSchema = z.object({
  candidates: z.array(ReviewCandidateSchema).max(500),
  duplicateGroups: z.array(DuplicateGroupSchema).max(500),
}).strict()

export const ResultsTaskInputSchema = z.object({ taskId: z.string().uuid() }).strict()

// 线索池：跨任务汇总的扁平行，只包含展示和导出需要的字段。
export const LeadPoolRowSchema = z.object({
  candidateId: z.string(),
  // 来源采集任务。此前线索池是一张纯扁平表，采完就融进历史里，
  // 用户分不出「这次找到的」和「上次就有的」——批次标签由 LeadPoolListSchema.batches 提供。
  taskId: z.string(),
  displayName: z.string(),
  primaryDomain: z.string().optional(),
  websiteUrl: z.string().optional(),
  address: z.string().optional(),
  // 地址此前只有一行街道文本，用户看不出是哪个国家/城市，也没法核对采集范围对不对。
  // 这三段来自候选自身的结构化字段（地图面板 / 官网 JSON-LD），不是从 address 里猜的。
  country: z.string().optional(),
  region: z.string().optional(),
  city: z.string().optional(),
  description: z.string().optional(),
  emails: z.array(z.string()),
  phones: z.array(z.string()),
  socials: z.array(z.object({ kind: z.string(), value: z.string() }).strict()),
  providers: z.array(z.string()),
  sources: z.array(z.object({
    provider: z.string(),
    sourceUrl: z.string(),
    pageTitle: z.string().optional(),
  }).strict()).max(100),
  updatedAt: z.string(),
  // 本地导入标记：preview/commit 确认该候选已存在于线上客户库后为 true。
  imported: z.boolean(),
}).strict()

// 一次采集 = 一个批次。label 用用户当时输入的搜索词，时间用任务创建时间。
export const LeadPoolBatchSchema = z.object({
  taskId: z.string(),
  label: z.string(),
  collectedAt: z.string(),
  count: z.number().int().nonnegative(),
}).strict()

// 导出/导入的过滤开关：没有邮箱的线索发不了开发信，默认不带出去。
// 此前的口径是「邮箱或电话」，但只有电话的线索进不了邮件触达流程，等于导出了也用不上。
// taskId 跟随界面上的批次筛选：用户筛了「本次」再导出，导出的就该是那一批。
// completeOnly 是更严的一档：只导出「四要素齐全」的线索（见 isCompleteLead），
// 它比 emailOnly 更窄，开启后 emailOnly 的取值不再起作用。
export const PoolExportInputSchema = z.object({
  emailOnly: z.boolean(),
  completeOnly: z.boolean().optional(),
  taskId: z.string().uuid().optional(),
}).strict()

/**
 * 「四要素齐全」的线索：公司名 + 邮箱 + 电话 + 地址俱全。
 *
 * 这是用户口中「有效线索」的定义，也是采集页设的 N 想要凑满的那个数。注意它**不是**
 * 采集器的停止口径——停止仍以「有邮箱（能发开发信）」为准（见 collection-orchestrator
 * 的 usableCount），这里只用于「看得见完整度」和「仅导出四要素齐全」。放在 shared 里，
 * 主进程导出与渲染进程统计共用同一份判定，避免两处口径漂移。
 */
export function isCompleteLead(row: {
  displayName?: string
  emails: readonly string[]
  phones?: readonly string[]
  address?: string
}): boolean {
  return Boolean(row.displayName?.trim())
    && row.emails.length > 0
    && (row.phones?.length ?? 0) > 0
    && Boolean(row.address?.trim())
}

export const PoolScopeInputSchema = z.object({ taskId: z.string().uuid().optional() }).strict()

// 采集完成后对这批线索做 AI 汇报分析 + 推荐。report 为 null 表示没配 DeepSeek key 或调用失败。
export const LeadAnalyzeInputSchema = z.object({ taskId: z.string().uuid() }).strict()
export const LeadAnalyzeResultSchema = z.object({ report: z.string().nullable() }).strict()

export const LeadPoolListSchema = z.object({
  rows: z.array(LeadPoolRowSchema).max(5_000),
  batches: z.array(LeadPoolBatchSchema).max(500),
}).strict()

// 线索池导入：返回完整候选 payload，供导入对话框直接复用。
export const LeadPoolCandidatesSchema = z.object({ candidates: z.array(StoredCandidateSchema).max(5_000) }).strict()

export const ResultEditInputSchema = z.object({
  taskId: z.string().uuid(),
  candidateId: z.string().uuid(),
  field: z.enum(['displayName', 'legalName', 'description', 'websiteUrl', 'country', 'region', 'city', 'address']),
  value: z.string().trim().min(1).max(4_000),
}).strict()

export const DuplicateResolveInputSchema = z.object({
  taskId: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(2).max(20),
  survivorCandidateId: z.string().uuid(),
  decision: z.enum(['merge', 'keep_both', 'exclude']),
}).strict().superRefine((value, context) => {
  if (!value.candidateIds.includes(value.survivorCandidateId)) {
    context.addIssue({ code: 'custom', message: 'Survivor must be in the duplicate group', path: ['survivorCandidateId'] })
  }
})

export const OpenLeadInputSchema = z.object({ leadId: z.string().uuid() }).strict()

export const LeadCommitIpcSchema = z.object({
  batchId: z.string().uuid(),
  input: LeadImportCommitRequestSchema,
}).strict()

export const BrowserBoundsSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  planId: z.string().uuid().optional(),
}).strict()

export const BrowserAutomationStateSchema = z.object({
  status: z.enum(['idle', 'running', 'paused', 'needs_user', 'completed', 'failed']),
  uniqueCandidateCount: z.number().int().nonnegative(),
  activeTaskId: z.string().uuid().optional(),
  activePlanId: z.string().uuid().optional(),
  queuedPlanIds: z.array(z.string().uuid()).max(100).default([]),
  reason: z.string().max(2_000).optional(),
  finishedTaskIds: z.array(z.string().uuid()).max(100).optional(),
  activeQuery: z.string().max(500).optional(),
  taskProgress: z.object({ index: z.number().int().positive(), total: z.number().int().positive() }).strict().optional(),
  cellProgress: z.object({ index: z.number().int().positive(), total: z.number().int().positive() }).strict().optional(),
  userControlled: z.boolean(),
  cancelled: z.boolean(),
  phase: z.enum(['idle', 'searching', 'enriching', 'done']),
  enrich: z.object({
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    current: z.string().max(500).optional(),
  }).strict(),
}).strict()

export const BrowserHostStateSchema = z.object({
  attached: z.boolean(),
  url: z.string().max(10_000),
  title: z.string().max(1_000),
  loading: z.boolean(),
}).strict()

export const BrowserStateResponseSchema = z.object({
  automation: BrowserAutomationStateSchema,
  browser: BrowserHostStateSchema,
}).strict()

export const DesktopAuthStateSchema = z.discriminatedUnion('signedIn', [
  z.object({
    signedIn: z.literal(false),
    secureStorageUnavailable: z.boolean(),
  }).strict(),
  z.object({
    signedIn: z.literal(true),
    secureStorageUnavailable: z.boolean(),
    principal: MeResponseSchema,
    accessExpiresAt: z.string().datetime({ offset: true }),
  }).strict(),
])

export const DesktopAuthLoginInputSchema = DesktopLoginRequestSchema

/**
 * 登录失败码里「界面有对应本地化文案」的那一组。
 *
 * 主进程 loginFailure() 负责把错误归成这些码，界面按码取 `auth.<code>` 文案——
 * 主进程不再返回中文，切英文时才不会突然冒出中文。这份清单是**唯一来源**：
 * LoginPage 据此决定哪些码要本地化、其余回退到 AUTH_FAILED；i18n 单测据此断言
 * 每个码在中英表里都有文案。新增一个码却忘了配文案，会在测试里当场挂掉，
 * 而不是上线后静默回退成一句通用错误。
 */
export const AUTH_MESSAGE_CODES = [
  'AUTH_PASSWORD_TOO_SHORT', 'AUTH_EMAIL_INVALID', 'AUTH_INPUT_INVALID',
  'AUTH_INVALID_CREDENTIALS', 'AUTH_TENANT_REQUIRED', 'RATE_LIMITED',
  'AUTH_UNSUPPORTED_SERVER', 'AUTH_FAILED', 'AUTH_UNAVAILABLE',
] as const
export type AuthMessageCode = (typeof AUTH_MESSAGE_CODES)[number]

export const DesktopAuthLoginResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), state: DesktopAuthStateSchema }).strict(),
  z.object({
    ok: z.literal(false),
    code: z.string().min(1).max(100),
    message: z.string().min(1).max(500),
  }).strict(),
])

export const ImagePickInputSchema = z.object({
  taskId: z.string().uuid(),
  existingCount: z.number().int().min(0).max(5),
}).strict()

export const ImportedImageAssetSchema = SearchImageSchema.extend({
  thumbnailDataUrl: z.string().startsWith('data:image/').max(2_000_000),
}).strict()

export const ImageDeleteInputSchema = z.object({
  taskId: z.string().uuid(),
  localAssetId: z.string().uuid(),
}).strict()

export const SaveTaskPlanInputSchema = z.object({
  taskId: z.string().uuid(),
  draft: TaskDraftSchema,
  plan: SearchPlanSchema,
}).strict()


export const TaskIdInputSchema = z.object({ taskId: z.string().uuid() }).strict()

export const TaskQueueEntrySchema = z.object({
  taskId: z.string().uuid(),
  position: z.number().int().positive(),
}).strict()

export const TaskQueueStateSchema = z.object({
  activePlanId: z.string().uuid().nullable(),
  queued: z.array(TaskQueueEntrySchema).max(100),
}).strict()

export const TaskEnqueueResultSchema = TaskQueueStateSchema.extend({
  task: CollectionTaskSchema,
  disposition: z.enum(['active', 'queued']),
  position: z.number().int().positive().optional(),
}).strict()

export const TaskListSchema = z.array(CollectionTaskSchema).max(500)

export type DesktopAuthState = z.infer<typeof DesktopAuthStateSchema>
export type DesktopAuthLoginResult = z.infer<typeof DesktopAuthLoginResultSchema>
export type BrowserStateResponse = z.infer<typeof BrowserStateResponseSchema>
export type TaskQueueState = z.infer<typeof TaskQueueStateSchema>
export type TaskEnqueueResult = z.infer<typeof TaskEnqueueResultSchema>

export interface DesktopAuthBridge {
  state(): Promise<DesktopAuthState>
  login(input: DesktopLoginRequest): Promise<DesktopAuthLoginResult>
  logout(): Promise<void>
}

export interface AivoyaDesktopBridge {
  app: {
    getVersion(): Promise<string>
    openLead(input: { leadId: string }): Promise<void>
  }
  auth: DesktopAuthBridge
  settings: {
    get(): Promise<z.infer<typeof DesktopSettingsSchema>>
    save(input: z.infer<typeof DesktopSettingsSchema>): Promise<z.infer<typeof DesktopSettingsSchema>>
    clearData(input: z.infer<typeof ClearLocalDataInputSchema>): Promise<{ deletedTasks: number }>
  }
  planner: {
    interpret(input: InterpretDraftRequest): Promise<InterpretDraftResponse>
    generate(input: GenerateSearchPlanRequest): Promise<SearchPlan>
  }
  tasks: {
    list(): Promise<z.infer<typeof TaskListSchema>>
    savePlan(input: { taskId: string; draft: TaskDraft; plan: SearchPlan }): Promise<z.infer<typeof CollectionTaskSchema>>
    enqueuePlan(input: { taskId: string; draft: TaskDraft; plan: SearchPlan }): Promise<TaskEnqueueResult>
    queueState(): Promise<TaskQueueState>
    cancel(input: { taskId: string }): Promise<TaskQueueState>
    resume(input: { taskId: string }): Promise<TaskQueueState>
  }
  images: {
    pick(input: { taskId: string; existingCount: number }): Promise<Array<SearchImage & { thumbnailDataUrl: string }>>
    delete(input: { taskId: string; localAssetId: string }): Promise<void>
  }
  browser: {
    start(plan: SearchPlan): Promise<void>
    state(): Promise<BrowserStateResponse>
    setBounds(bounds: z.infer<typeof BrowserBoundsSchema>): Promise<void>
    /** 领英页用：把原生浏览器视图显示到给定 bounds（宽高为 0 = 隐藏），不经采集编排。 */
    showStandalone(bounds: z.infer<typeof BrowserBoundsSchema>): Promise<void>
    pause(input?: { taskId: string }): Promise<void>
    resume(input?: { taskId: string }): Promise<void>
    takeOver(input?: { taskId: string }): Promise<void>
    returnControl(input?: { taskId: string }): Promise<void>
    skipTask(input?: { taskId: string }): Promise<void>
    cancel(input?: { taskId: string }): Promise<void>
  }
  results: {
    list(input: { taskId: string }): Promise<z.infer<typeof ResultListSchema>>
    edit(input: z.infer<typeof ResultEditInputSchema>): Promise<z.infer<typeof ResultListSchema>>
    resolveDuplicate(input: z.infer<typeof DuplicateResolveInputSchema>): Promise<z.infer<typeof ResultListSchema>>
  }
  leads: {
    preview(input: LeadImportPreviewRequest): Promise<LeadImportPreviewResponse>
    commit(input: { batchId: string; input: LeadImportCommitRequest }): Promise<LeadImportCommitResponse>
  }
  leadsPool: {
    list(): Promise<z.infer<typeof LeadPoolListSchema>>
    candidates(input?: { taskId?: string }): Promise<z.infer<typeof LeadPoolCandidatesSchema>>
    analyze(input: { taskId: string }): Promise<z.infer<typeof LeadAnalyzeResultSchema>>
    exportCsv(input: { emailOnly: boolean; completeOnly?: boolean; taskId?: string }): Promise<{ saved: boolean; path?: string | undefined; rowCount?: number | undefined }>
    exportExcel(input: { emailOnly: boolean; completeOnly?: boolean; taskId?: string }): Promise<{ saved: boolean; path?: string | undefined; rowCount?: number | undefined }>
  }
  /** 采集技能注册表。界面从这里取平台清单、标签与能力，不再各自硬编码。 */
  skills: {
    list(): Promise<z.infer<typeof SkillListSchema>>
  }
  /** 内置多模型：列出可选模型 + 当前选中；set 切换并返回最新清单。 */
  models: {
    list(): Promise<z.infer<typeof ModelListResultSchema>>
    set(input: z.infer<typeof ModelSetInputSchema>): Promise<z.infer<typeof ModelListResultSchema>>
  }
  /**
   * 领英决策人挖掘：对已带公司领英链接的线索，进 People 页只读抓负责人、推导（未验证）邮箱。
   * status 报浏览器是否被采集占用；targets 列可挖线索；mine 挖单条并落库；decisionMakers 读已挖结果。
   */
  linkedin: {
    status(): Promise<z.infer<typeof LinkedInStatusSchema>>
    targets(): Promise<z.infer<typeof LinkedInTargetListSchema>>
    mine(input: z.infer<typeof LinkedInMineInputSchema>): Promise<z.infer<typeof LinkedInMineResultSchema>>
    decisionMakers(): Promise<z.infer<typeof LinkedInDecisionMakerListSchema>>
    openLogin(): Promise<void>
  }
}
