import { randomUUID } from 'node:crypto'
import { createSkillRegistry } from '../skills/registry.js'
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

// Google / Bing 一页自然结果约 10 条；单条检索式至少要能吃完一页。
const ONE_PAGE_OF_RESULTS = 10

// google_lens 同时支持关键词 Google Images 和旧 Lens 上传；只有 Bing 仍然是纯上传通道。
const IMAGE_UPLOAD_SURFACES = new Set(['bing_visual_search'])
const MAX_TASKS = 72
// 单条检索式的抓取上限。翻页型渠道可以一直往下翻，但不能无上限，
// 否则一条冷门检索式会把整轮采集拖死在同一个查询上。
const MAX_RESULTS_PER_QUERY = 120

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
  // 但下限必须 ≥ 一页的量：Google 一页约 10 条自然结果，20 家 ÷ 8 条检索式 = 每条 3 家，
  // 意味着连第一页都没吃完就换词了——用户看到的就是「不停换搜索词，搜到了也不多抓」。
  // 全局 targetCount 在 runner 里另有拦截，所以放宽单条上限不会造成超量抓取。
  const perQueryLimit = Math.min(
    draft.targetCount,
    Math.max(ONE_PAGE_OF_RESULTS, Math.ceil(draft.targetCount / queries.length)),
  )
  // 关键词搜索和图片搜索继续往下翻页/滚动就能拿到更多结果，不必换检索式；
  // 而过滤（电商平台、非目标行业、没有邮箱）会吃掉大半发现量，按平摊值封顶
  // 等于第一条检索式还没吃完一页就换词，最后凑不够有效线索。
  // 地图不吃这一套：同一关键词在同一片区域的商家就那么多，只能靠换词或换网格。
  const registry = createSkillRegistry()
  const deepLimit = Math.min(draft.targetCount * 3, MAX_RESULTS_PER_QUERY)
  const limitFor = (surface: string) =>
    registry.get(surface)?.capabilities.deepensByPaging ? Math.max(perQueryLimit, deepLimit) : perQueryLimit

  const tasks = draft.channels.flatMap((surface) => {
    // 以图搜图靠图片而非文字命中，多条检索式没有意义，保持单任务。
    if (IMAGE_UPLOAD_SURFACES.has(surface) || (surface === 'google_lens' && draft.images.length > 0)) {
      return [{
        id: randomUUID(),
        surface,
        englishQuery: queries[0]!,
        resultLimit: limitFor(surface),
        imageAssetIds: draft.images.map((image) => image.localAssetId),
        enabled: true,
        status: 'draft' as const,
      }]
    }
    return queries.map((englishQuery) => ({
      id: randomUUID(),
      surface,
      englishQuery,
      resultLimit: limitFor(surface),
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
