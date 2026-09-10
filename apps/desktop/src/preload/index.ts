import { contextBridge, ipcRenderer } from 'electron'
import { z } from 'zod'
import { CollectionTaskSchema } from '../shared/models.js'
import type { DesktopLoginRequest } from '@aivoya/contracts'
import {
  DesktopAuthLoginInputSchema,
  DesktopAuthLoginResultSchema,
  DesktopAuthStateSchema,
  BrowserStateResponseSchema,
  DesktopSettingsSchema,
  ClearLocalDataInputSchema,
  ImageDeleteInputSchema,
  ImagePickInputSchema,
  ImportedImageAssetSchema,
  IPC_CHANNELS,
  PoolExportInputSchema,
  PoolScopeInputSchema,
  DuplicateResolveInputSchema,
  LeadCommitIpcSchema,
  LeadPoolCandidatesSchema,
  LeadAnalyzeInputSchema,
  LeadAnalyzeResultSchema,
  LeadPoolListSchema,
  ModelListResultSchema,
  ModelSetInputSchema,
  LinkedInStatusSchema,
  LinkedInTargetListSchema,
  LinkedInMineInputSchema,
  LinkedInMineResultSchema,
  LinkedInDecisionMakerListSchema,
  OpenLeadInputSchema,
  ResultEditInputSchema,
  ResultListSchema,
  ResultsTaskInputSchema,
  SaveTaskPlanInputSchema,
  TaskEnqueueResultSchema,
  TaskIdInputSchema,
  TaskListSchema,
  TaskQueueStateSchema,
  type AivoyaDesktopBridge,
} from '../shared/ipc.js'
import { SkillListSchema } from '../shared/skills.js'
import {
  GenerateSearchPlanRequestSchema,
  InterpretDraftRequestSchema,
  InterpretDraftResponseSchema,
  SearchPlanSchema,
  type GenerateSearchPlanRequest,
  type InterpretDraftRequest,
} from '@aivoya/contracts/lead-search'
import {
  LeadImportCommitResponseSchema,
  LeadImportPreviewRequestSchema,
  LeadImportPreviewResponseSchema,
} from '@aivoya/contracts/lead-import'

const bridge = Object.freeze<AivoyaDesktopBridge>({
  app: Object.freeze({
    getVersion: () => ipcRenderer.invoke(IPC_CHANNELS.appGetVersion),
    openLead: (input) => ipcRenderer.invoke(IPC_CHANNELS.appOpenLead, OpenLeadInputSchema.parse(input)),
  }),
  auth: Object.freeze({
    state: async () => DesktopAuthStateSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.authState)),
    login: async (input: DesktopLoginRequest) => DesktopAuthLoginResultSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.authLogin,
      DesktopAuthLoginInputSchema.parse(input),
    )),
    logout: () => ipcRenderer.invoke(IPC_CHANNELS.authLogout),
  }),
  settings: Object.freeze({
    get: async () => DesktopSettingsSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.settingsGet)),
    save: async (input) => DesktopSettingsSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.settingsSave, DesktopSettingsSchema.parse(input),
    )),
    clearData: (input) => ipcRenderer.invoke(IPC_CHANNELS.settingsClearData, ClearLocalDataInputSchema.parse(input)),
  }),
  planner: Object.freeze({
    interpret: async (input: InterpretDraftRequest) => InterpretDraftResponseSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.plannerInterpret,
      InterpretDraftRequestSchema.parse(input),
    )),
    generate: async (input: GenerateSearchPlanRequest) => SearchPlanSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.plannerGenerate,
      GenerateSearchPlanRequestSchema.parse(input),
    )),
  }),
  tasks: Object.freeze({
    list: async () => TaskListSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.tasksList)),
    savePlan: async (input) => CollectionTaskSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.tasksSavePlan,
      SaveTaskPlanInputSchema.parse(input),
    )),
    enqueuePlan: async (input) => TaskEnqueueResultSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.tasksEnqueuePlan,
      SaveTaskPlanInputSchema.parse(input),
    )),
    queueState: async () => TaskQueueStateSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.tasksQueueState)),
    cancel: async (input) => TaskQueueStateSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.tasksCancel,
      TaskIdInputSchema.parse(input),
    )),
    resume: async (input) => TaskQueueStateSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.tasksResume,
      TaskIdInputSchema.parse(input),
    )),
  }),
  images: Object.freeze({
    pick: async (input) => ImportedImageAssetSchema.array().parse(await ipcRenderer.invoke(
      IPC_CHANNELS.imagesPick,
      ImagePickInputSchema.parse(input),
    )),
    delete: (input) => ipcRenderer.invoke(IPC_CHANNELS.imagesDelete, ImageDeleteInputSchema.parse(input)),
  }),
  browser: Object.freeze({
    start: (plan) => ipcRenderer.invoke(IPC_CHANNELS.browserStart, SearchPlanSchema.parse(plan)),
    state: async () => BrowserStateResponseSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.browserState)),
    setBounds: (bounds) => ipcRenderer.invoke(IPC_CHANNELS.browserSetBounds, bounds),
    showStandalone: (bounds) => ipcRenderer.invoke(IPC_CHANNELS.browserShowStandalone, bounds),
    pause: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserPause, input ? TaskIdInputSchema.parse(input) : undefined),
    resume: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserResume, input ? TaskIdInputSchema.parse(input) : undefined),
    takeOver: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserTakeOver, input ? TaskIdInputSchema.parse(input) : undefined),
    returnControl: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserReturnControl, input ? TaskIdInputSchema.parse(input) : undefined),
    skipTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserSkipTask, input ? TaskIdInputSchema.parse(input) : undefined),
    cancel: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserCancel, input ? TaskIdInputSchema.parse(input) : undefined),
  }),
  results: Object.freeze({
    list: async (input) => ResultListSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.resultsList, ResultsTaskInputSchema.parse(input),
    )),
    edit: async (input) => ResultListSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.resultsEdit, ResultEditInputSchema.parse(input),
    )),
    resolveDuplicate: async (input) => ResultListSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.resultsResolveDuplicate, DuplicateResolveInputSchema.parse(input),
    )),
  }),
  leads: Object.freeze({
    preview: async (input) => LeadImportPreviewResponseSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.leadsPreview, LeadImportPreviewRequestSchema.parse(input),
    )),
    commit: async (input) => LeadImportCommitResponseSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.leadsCommit, LeadCommitIpcSchema.parse(input),
    )),
  }),
  leadsPool: Object.freeze({
    list: async () => LeadPoolListSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolList)),
    candidates: async (input?: unknown) => LeadPoolCandidatesSchema.parse(
      await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolCandidates, PoolScopeInputSchema.parse(input ?? {})),
    ),
    analyze: async (input: unknown) => LeadAnalyzeResultSchema.parse(
      await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolAnalyze, LeadAnalyzeInputSchema.parse(input)),
    ),
    exportCsv: async (input: unknown) => exportResult(
      await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolExportCsv, PoolExportInputSchema.parse(input)),
    ),
    exportExcel: async (input: unknown) => exportResult(
      await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolExportExcel, PoolExportInputSchema.parse(input)),
    ),
  }),
  skills: Object.freeze({
    list: async () => SkillListSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.skillsList)),
  }),
  models: Object.freeze({
    list: async () => ModelListResultSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.modelsList)),
    set: async (input) => ModelListResultSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.modelsSet, ModelSetInputSchema.parse(input),
    )),
  }),
  linkedin: Object.freeze({
    status: async () => LinkedInStatusSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.linkedinStatus)),
    targets: async () => LinkedInTargetListSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.linkedinTargets)),
    mine: async (input) => LinkedInMineResultSchema.parse(await ipcRenderer.invoke(
      IPC_CHANNELS.linkedinMine, LinkedInMineInputSchema.parse(input),
    )),
    decisionMakers: async () => LinkedInDecisionMakerListSchema.parse(
      await ipcRenderer.invoke(IPC_CHANNELS.linkedinDecisionMakers),
    ),
    openLogin: async () => { await ipcRenderer.invoke(IPC_CHANNELS.linkedinOpenLogin) },
  }),
})

function exportResult(value: unknown) {
  return z.object({
    saved: z.boolean(),
    path: z.string().optional(),
    rowCount: z.number().int().nonnegative().optional(),
  }).strict().parse(value)
}

const rendererOrigin = (globalThis as typeof globalThis & {
  location?: { origin?: string }
}).location?.origin
if (rendererOrigin === 'app://aivoya' || rendererOrigin === 'http://127.0.0.1:3366') {
  contextBridge.exposeInMainWorld('aivoyaDesktop', bridge)
}
