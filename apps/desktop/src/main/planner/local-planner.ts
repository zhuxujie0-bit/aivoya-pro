import { randomUUID } from 'node:crypto'
import type {
  GenerateSearchPlanRequest,
  InterpretDraftRequest,
  InterpretDraftResponse,
  SearchPlan,
  TaskDraft,
} from '@aivoya/contracts'

// 未登录（免密本地模式）时的离线规划实现：
// 不做服务端 AI 翻译/扩词，直接把用户输入作为搜索词，生成可编辑的采集计划。
// 用户仍可在计划编辑器里手动修改每条查询词。

function defaultDraft(message: string): TaskDraft {
  return {
    originalInput: message,
    companyRoles: [],
    exclusions: [],
    location: { mode: 'global' },
    targetCount: 50,
    channels: [],
    images: [],
    confirmedFields: [],
  }
}

export function localInterpret(request: InterpretDraftRequest): InterpretDraftResponse {
  // 本地模式没有服务端 AI 合并语义，最新输入直接作为搜索词（最新输入优先）。
  const base = request.draft ?? defaultDraft(request.message)
  const draft: TaskDraft = { ...base, originalInput: request.message }
  return { draft, nextField: null, question: null, choices: [], imageAnalyses: [] }
}

function locationText(draft: TaskDraft): string {
  if (draft.location.mode === 'area') return [draft.location.region, draft.location.country].filter(Boolean).join(' ')
  if (draft.location.mode === 'radius') return [draft.location.city, draft.location.country].filter(Boolean).join(' ')
  return ''
}

export function localGeneratePlan(request: GenerateSearchPlanRequest): SearchPlan {
  const { draft } = request
  // 地图选点已有精确坐标，地名不再拼进查询词（地址文本会污染搜索，如 "Mosquito Killer 3372"）。
  const hasCenter = draft.location.mode === 'radius' && draft.location.center !== undefined
  const suffix = hasCenter ? '' : locationText(draft)
  const query = suffix ? `${draft.originalInput} ${suffix}` : draft.originalInput
  return {
    id: request.planId ?? randomUUID(),
    originalInput: draft.originalInput,
    translatedIntent: draft.originalInput,
    companyRoles: draft.companyRoles.length > 0 ? draft.companyRoles : ['buyer'],
    exclusions: draft.exclusions,
    location: draft.location,
    targetCount: draft.targetCount,
    images: draft.images,
    tasks: draft.channels.map((surface) => ({
      id: randomUUID(),
      surface,
      englishQuery: query,
      resultLimit: draft.targetCount,
      // 以图搜图渠道必须挂载图片资产，上传时才找得到文件。
      imageAssetIds: surface === 'google_lens' || surface === 'bing_visual_search'
        ? draft.images.map((image) => image.localAssetId)
        : [],
      enabled: true,
      status: 'draft' as const,
    })),
  }
}
