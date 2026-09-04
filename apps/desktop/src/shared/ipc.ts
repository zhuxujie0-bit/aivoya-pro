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
  leadsPoolExportCsv: 'leads-pool:export-csv',
  leadsPoolExportExcel: 'leads-pool:export-excel',
  skillsList: 'skills:list',
} as const

export const DesktopSettingsSchema = z.object({
  analyticsEnabled: z.boolean(),
  notificationSound: z.boolean(),
  locale: z.enum(['zh-CN', 'en-US']),
  // 可选：DeepSeek API Key，用于 AI 清洗候选企业数据（公司名规范化、业务简介、主联系方式）。
  deepseekApiKey: z.string().max(200).optional(),
}).strict()

export const ClearLocalDataInputSchema = z.object({ confirmation: z.literal('删除本地数据') }).strict()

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
export const PoolExportInputSchema = z.object({
  emailOnly: z.boolean(),
  taskId: z.string().uuid().optional(),
}).strict()

export const PoolScopeInputSchema = z.object({ taskId: z.string().uuid().optional() }).strict()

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
    exportCsv(input: { emailOnly: boolean; taskId?: string }): Promise<{ saved: boolean; path?: string | undefined; rowCount?: number | undefined }>
    exportExcel(input: { emailOnly: boolean; taskId?: string }): Promise<{ saved: boolean; path?: string | undefined; rowCount?: number | undefined }>
  }
  /** 采集技能注册表。界面从这里取平台清单、标签与能力，不再各自硬编码。 */
  skills: {
    list(): Promise<z.infer<typeof SkillListSchema>>
  }
}
