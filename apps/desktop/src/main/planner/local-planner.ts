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

const IMAGE_SURFACES = new Set(['google_lens', 'bing_visual_search'])
const MAX_TASKS = 72

// englishQueries 由 query-generator 用 AI 生成（准确行业术语 + 近义词 + 商业意图词）。
// 拿不到时回落到用户原始输入——退化但不阻塞采集。
export function localGeneratePlan(
  request: GenerateSearchPlanRequest,
  englishQueries?: readonly string[],
): SearchPlan {
  const { draft } = request
  // 地图选点已有精确坐标，地名不再拼进查询词（地址文本会污染搜索，如 "Mosquito Killer 3372"）。
  const hasCenter = draft.location.mode === 'radius' && draft.location.center !== undefined
  const suffix = hasCenter ? '' : locationText(draft)
  const base = englishQueries && englishQueries.length > 0 ? [...englishQueries] : [draft.originalInput]
  const queries = base.map((query) => (suffix ? `${query} ${suffix}` : query))
  // 目标数量在多条检索式之间平摊，避免 N 条查询各取 targetCount 造成 N 倍抓取量。
  const perQueryLimit = Math.max(1, Math.ceil(draft.targetCount / queries.length))

  const tasks = draft.channels.flatMap((surface) => {
    // 以图搜图靠图片而非文字命中，多条检索式没有意义，保持单任务。
    if (IMAGE_SURFACES.has(surface)) {
      return [{
        id: randomUUID(),
        surface,
        englishQuery: queries[0]!,
        resultLimit: draft.targetCount,
        imageAssetIds: draft.images.map((image) => image.localAssetId),
        enabled: true,
        status: 'draft' as const,
      }]
    }
    return queries.map((englishQuery) => ({
      id: randomUUID(),
      surface,
      englishQuery,
      resultLimit: perQueryLimit,
      imageAssetIds: [] as string[],
      enabled: true,
      status: 'draft' as const,
    }))
  }).slice(0, MAX_TASKS)

  return {
    id: request.planId ?? randomUUID(),
    originalInput: draft.originalInput,
    translatedIntent: queries[0] ?? draft.originalInput,
    companyRoles: draft.companyRoles.length > 0 ? draft.companyRoles : ['buyer'],
    exclusions: draft.exclusions,
    location: draft.location,
    targetCount: draft.targetCount,
    images: draft.images,
    tasks,
  }
}
