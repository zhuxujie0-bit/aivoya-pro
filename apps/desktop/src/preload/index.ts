import { contextBridge, ipcRenderer } from 'electron'
import { z } from 'zod'
import type { DesktopLoginRequest } from '@aivoya/contracts'
import {
  DesktopAuthLoginInputSchema,
  DesktopAuthLoginResultSchema,
  DesktopAuthStateSchema,
  DesktopSettingsSchema,
  ClearLocalDataInputSchema,
  ImageDeleteInputSchema,
  ImagePickInputSchema,
  ImportedImageAssetSchema,
  IPC_CHANNELS,
  DuplicateResolveInputSchema,
  LeadCommitIpcSchema,
  LeadPoolCandidatesSchema,
  LeadPoolListSchema,
  OpenLeadInputSchema,
  ResultEditInputSchema,
  ResultListSchema,
  ResultsTaskInputSchema,
  SaveTaskPlanInputSchema,
  type AivoyaDesktopBridge,
} from '../shared/ipc.js'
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
    list: () => ipcRenderer.invoke(IPC_CHANNELS.tasksList),
    savePlan: (input) => ipcRenderer.invoke(IPC_CHANNELS.tasksSavePlan, SaveTaskPlanInputSchema.parse(input)),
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
    state: () => ipcRenderer.invoke(IPC_CHANNELS.browserState),
    setBounds: (bounds) => ipcRenderer.invoke(IPC_CHANNELS.browserSetBounds, bounds),
    pause: () => ipcRenderer.invoke(IPC_CHANNELS.browserPause),
    resume: () => ipcRenderer.invoke(IPC_CHANNELS.browserResume),
    takeOver: () => ipcRenderer.invoke(IPC_CHANNELS.browserTakeOver),
    returnControl: () => ipcRenderer.invoke(IPC_CHANNELS.browserReturnControl),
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
    candidates: async () => LeadPoolCandidatesSchema.parse(await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolCandidates)),
    exportCsv: async () => {
      const result = await ipcRenderer.invoke(IPC_CHANNELS.leadsPoolExportCsv)
      return z.object({ saved: z.boolean(), path: z.string().optional() }).strict().parse(result)
    },
  }),
})

const rendererOrigin = (globalThis as typeof globalThis & {
  location?: { origin?: string }
}).location?.origin
if (rendererOrigin === 'app://aivoya' || rendererOrigin === 'http://127.0.0.1:3366') {
  contextBridge.exposeInMainWorld('aivoyaDesktop', bridge)
}
