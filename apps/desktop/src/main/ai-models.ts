import type { SettingsRepository } from './storage/settings-repository.js'

// 内置多模型：各家都是 OpenAI 兼容的 /chat/completions，只是 base URL、模型名、key 不同。
// 用户在对话框工具行里选择，选中的模型用于全部 AI 功能（数据清洗 / 检索式生成 /
// 线索分析 / 行业相关性判定）；没配 key 的模型在选择器里禁用，选它会回落到 DeepSeek。
//
// 取舍说明：随安装包分发的 key 可被从 asar 中提取，存在被他人滥用 / 触发限流的风险。
// 这是「开箱即用、无需用户配置」换来的代价；要更安全应改为服务端代理调用。
export const BUILT_IN_DEEPSEEK_KEY = 'sk-f6e1a180f89e40f192d2e892dc9021e8'

// 接入信息（base URL 与模型名已按业务方提供校正）：
//   Kimi（OpenAI 兼容）：https://api.kimi.com/coding/v1，模型 k3 / k2.6
//   小米 MiMo：https://token-plan-cn.xiaomimimo.com/v1，模型 mimo-v2.5-pro / mimo-v2.5
// 只差 API key（Bearer）：把下面两个常量从 '' 改成真实 key，模型即在选择器里可用。
const KIMI_API_KEY = 'sk-kimi-sKquB3onkENOiMT2AoPBXmGTKqaoe34hmAkdPUGuBBtBqbrouOreEqKGGIgJZakF'
const MIMO_API_KEY = 'tp-cwpd6ad3yi326e02uvwero8y4zvm1dsy9ahnkyh5m7w05xbo'

export interface ChatModel {
  readonly id: string
  readonly label: string
  readonly provider: string
  /** 不含 /chat/completions 的接口前缀，例 https://api.deepseek.com */
  readonly baseUrl: string
  /** 传给 API 的模型名 */
  readonly model: string
  /** 内置 key；'' 表示未配置，该模型在选择器里禁用 */
  readonly apiKey: string
  /** 固定温度：部分推理模型（Kimi/MiMo）只接受 temperature=1，设了就覆盖各调用点的取值 */
  readonly temperature?: number
  /** 速度 / 定位说明，仅用于选择器提示 */
  readonly note?: string
}

// 注册表顺序即选择器展示顺序。默认 DeepSeek（已内置、开箱即用）。
export const CHAT_MODELS: readonly ChatModel[] = [
  { id: 'deepseek-v4', label: 'DeepSeek V4', provider: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: BUILT_IN_DEEPSEEK_KEY, note: '均衡 · 默认' },
  { id: 'kimi-k3', label: 'Kimi K3', provider: 'Kimi', baseUrl: 'https://api.kimi.com/coding/v1', model: 'k3', apiKey: KIMI_API_KEY, temperature: 1, note: '推理增强 · 长上下文' },
  { id: 'kimi-k2.6', label: 'Kimi k2.6', provider: 'Kimi', baseUrl: 'https://api.kimi.com/coding/v1', model: 'k2.6', apiKey: KIMI_API_KEY, temperature: 1, note: '日常快速' },
  { id: 'mimo-v2.5-pro', label: '小米 MiMo v2.5 Pro', provider: '小米', baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1', model: 'mimo-v2.5-pro', apiKey: MIMO_API_KEY, temperature: 1, note: '高能力' },
  { id: 'mimo-v2.5', label: '小米 MiMo v2.5', provider: '小米', baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1', model: 'mimo-v2.5', apiKey: MIMO_API_KEY, temperature: 1, note: '轻量快速' },
]

export const DEFAULT_MODEL_ID = 'deepseek-v4'

// DeepSeek 条目：用户在设置页填了自己的 key 就以用户的为准，否则用内置 key。
function deepseekModel(settings: SettingsRepository): ChatModel {
  const base = CHAT_MODELS[0]!
  const userKey = settings.get().deepseekApiKey?.trim()
  return userKey ? { ...base, apiKey: userKey } : base
}

// 解析当前应使用的模型：选中的模型未配置 key 就回落到 DeepSeek，保证 AI 功能始终能跑。
export function resolveChatModel(settings: SettingsRepository): ChatModel {
  const id = settings.get().modelId
  if (id && id !== DEFAULT_MODEL_ID) {
    const found = CHAT_MODELS.find((entry) => entry.id === id)
    if (found?.apiKey) return found
  }
  return deepseekModel(settings)
}

// 给渲染进程的公开列表：绝不带 apiKey。未配置项在选择器里禁用并提示「待配置」。
export interface PublicModel {
  readonly id: string
  readonly label: string
  readonly provider: string
  readonly note?: string
  readonly configured: boolean
}

export function listPublicModels(settings: SettingsRepository): { models: readonly PublicModel[]; currentId: string } {
  const models = CHAT_MODELS.map((entry) => ({
    id: entry.id,
    label: entry.label,
    provider: entry.provider,
    // DeepSeek 永远算已配置（有内置或用户 key）。
    configured: entry.id === DEFAULT_MODEL_ID ? true : Boolean(entry.apiKey),
    ...(entry.note ? { note: entry.note } : {}),
  }))
  return { models, currentId: resolveChatModel(settings).id }
}
