/**
 * 触达/授权模板（真实可复用，localStorage 持久化）。
 *
 * 统一「节奏模板库」与「授权模板」两个概念：一个模板 = 渠道 + 节奏节点 + 目标角色 +
 * 语气 + 授权范围。内置 12 套行业验证节奏；用户可在创建向导「另存为授权模板」保存自己的
 * 配置，跨会话复用（沿用 buyer-intelligence campaign-handoff 的 localStorage 先例）。
 *
 * 原则：无 mock 假象——保存的是用户真实配置，读回即用；坏数据防御式跳过。
 */
import type { ChannelKey } from '@/data/mock'
import type { RhythmStep } from '@/components/pages/campaigns/data'

export type OutboundChannel = Exclude<ChannelKey, 'landing'>
export type TemplateAuthScope = 'batch' | 'template'

export interface OutreachTemplate {
  id: string
  name: string
  description?: string
  /** 已启用渠道（由节奏节点去重得出）。 */
  channels: OutboundChannel[]
  /** 触达节奏节点（含逐节点渠道 + 间隔）。 */
  rhythm: RhythmStep[]
  role: string
  tone: string
  authScope: TemplateAuthScope
  /** 内置模板不可删除。 */
  builtin: boolean
  createdAt: string
}

export const OUTREACH_TEMPLATE_STORAGE_KEY = 'aivoya.campaigns.outreach-templates.v1'

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/* ============================== 节奏构造 ============================== */

interface SeqNode {
  waitDays: number
  channel: OutboundChannel
  label: string
}

/** 由「间隔+渠道+标签」序列构造 RhythmStep[]，自动累计 day 标签（D0/D3/…）。 */
function makeRhythm(seq: readonly SeqNode[]): RhythmStep[] {
  let acc = 0
  return seq.map((node, i) => {
    if (i > 0) acc += node.waitDays
    return { day: `D${acc}`, waitDays: i === 0 ? 0 : node.waitDays, channel: node.channel, label: node.label, done: false }
  })
}

function channelsOf(rhythm: readonly RhythmStep[]): OutboundChannel[] {
  const seen: OutboundChannel[] = []
  for (const step of rhythm) {
    if (step.channel === 'landing') continue
    const ch = step.channel as OutboundChannel
    if (!seen.includes(ch)) seen.push(ch)
  }
  return seen.length > 0 ? seen : ['email']
}

interface BuiltinSpec {
  id: string
  name: string
  description: string
  role?: string
  tone?: string
  seq: readonly SeqNode[]
}

const BUILTIN_SPECS: readonly BuiltinSpec[] = [
  {
    id: 'auto-parts-triple-email',
    name: '汽配首触三邮',
    description: '首封价值切入 → 第 4 天案例跟进 → 第 14 天技术资料收尾。',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 价值首触' },
      { waitDays: 4, channel: 'email', label: 'Email 案例跟进' },
      { waitDays: 10, channel: 'email', label: 'Email 技术资料' },
    ],
  },
  {
    id: 'linkedin-connect',
    name: '领英建立连接',
    description: '连接请求 → 行业洞察私信 → 公司页内容 → 正式方案。',
    tone: '专业亲和',
    seq: [
      { waitDays: 0, channel: 'linkedin', label: 'LinkedIn 连接请求' },
      { waitDays: 5, channel: 'linkedin', label: '行业洞察私信' },
      { waitDays: 7, channel: 'linkedin', label: '公司页内容' },
      { waitDays: 9, channel: 'linkedin', label: '正式方案' },
    ],
  },
  {
    id: 'whatsapp-sample',
    name: 'WhatsApp 样品跟单',
    description: '开场白 → 样品政策 → 产线视频，高频即时。',
    tone: '简洁直接',
    seq: [
      { waitDays: 0, channel: 'whatsapp', label: 'WhatsApp 开场白' },
      { waitDays: 3, channel: 'whatsapp', label: '样品政策' },
      { waitDays: 4, channel: 'whatsapp', label: '产线视频' },
    ],
  },
  {
    id: 'tier1-committee',
    name: 'Tier1 采购委员会',
    description: '面向多角色的分层内容，覆盖工程师与采购双视角。',
    role: '企业高管',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 决策层价值' },
      { waitDays: 6, channel: 'linkedin', label: 'LinkedIn 工程视角' },
      { waitDays: 7, channel: 'email', label: 'Email 认证与产能' },
      { waitDays: 7, channel: 'email', label: 'Email 成本测算' },
      { waitDays: 10, channel: 'email', label: 'Email 收口方案' },
    ],
  },
  {
    id: 'expo-activation',
    name: '展会线索激活',
    description: '会后 48 小时黄金跟进，展中话题延续。',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 会后跟进' },
      { waitDays: 2, channel: 'linkedin', label: 'LinkedIn 连接' },
      { waitDays: 8, channel: 'email', label: 'Email 方案' },
    ],
  },
  {
    id: 'distributor-network',
    name: '经销商网络拓展',
    description: '区域独家政策 + 库存周转卖点，西语本地化。',
    tone: '专业亲和',
    seq: [
      { waitDays: 0, channel: 'whatsapp', label: 'WhatsApp 区域政策' },
      { waitDays: 5, channel: 'whatsapp', label: '库存周转卖点' },
      { waitDays: 9, channel: 'whatsapp', label: '独家合作邀约' },
    ],
  },
  {
    id: 'cert-driven',
    name: '技术认证驱动',
    description: '以 DIN/IATF 认证为切入，附检测报告与公差链。',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 认证切入' },
      { waitDays: 6, channel: 'email', label: 'Email 检测报告' },
      { waitDays: 7, channel: 'email', label: 'Email 公差链' },
      { waitDays: 8, channel: 'email', label: 'Email 样件邀约' },
    ],
  },
  {
    id: 'supply-replacement',
    name: '断供替换方案',
    description: '双产线冗余 + 交期承诺，直击断供风险痛点。',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 风险切入' },
      { waitDays: 5, channel: 'email', label: 'Email 冗余产线' },
      { waitDays: 9, channel: 'email', label: 'Email 交期承诺' },
    ],
  },
  {
    id: 'cost-optimization',
    name: '成本优化提案',
    description: '综合成本对比表 + 降本测算，面向财务型采购。',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 成本对比' },
      { waitDays: 5, channel: 'email', label: 'Email 降本测算' },
      { waitDays: 9, channel: 'email', label: 'Email 试单邀约' },
    ],
  },
  {
    id: 'new-market-icebreaker',
    name: '新市场破冰',
    description: '目标国行业内容预热，先建认知再谈合作。',
    tone: '专业亲和',
    seq: [
      { waitDays: 0, channel: 'linkedin', label: 'LinkedIn 行业内容' },
      { waitDays: 7, channel: 'linkedin', label: '本地案例' },
      { waitDays: 10, channel: 'linkedin', label: '合作切入' },
      { waitDays: 11, channel: 'linkedin', label: '正式方案' },
    ],
  },
  {
    id: 'repurchase-activation',
    name: '老客户复购激活',
    description: '历史订单回顾 + 新品适配建议，短链路高转化。',
    seq: [
      { waitDays: 0, channel: 'email', label: 'Email 历史回顾' },
      { waitDays: 7, channel: 'email', label: 'Email 新品适配' },
    ],
  },
  {
    id: 'inquiry-fast-response',
    name: '询盘快速响应',
    description: '询盘后 24 小时内报价跟进，抢占决策窗口。',
    tone: '简洁直接',
    seq: [
      { waitDays: 0, channel: 'whatsapp', label: 'WhatsApp 即时报价' },
      { waitDays: 3, channel: 'whatsapp', label: '交期与样品' },
    ],
  },
]

/** 12 套内置节奏模板（真实预设：渠道 + 节奏节点）。 */
export const BUILTIN_TEMPLATES: readonly OutreachTemplate[] = BUILTIN_SPECS.map((spec) => {
  const rhythm = makeRhythm(spec.seq)
  return {
    id: `builtin:${spec.id}`,
    name: spec.name,
    description: spec.description,
    channels: channelsOf(rhythm),
    rhythm,
    role: spec.role ?? '采购负责人',
    tone: spec.tone ?? '正式商务',
    authScope: 'batch',
    builtin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
})

/* ============================== 用户模板（localStorage） ============================== */

function getBrowserStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  return window.localStorage
}

/** 内置 + 用户保存（用户模板在前，便于快速复用最近保存的）。 */
export function getOutreachTemplates(storage: StorageLike | null = getBrowserStorage()): OutreachTemplate[] {
  return [...getUserTemplates(storage), ...BUILTIN_TEMPLATES]
}

export function getUserTemplates(storage: StorageLike | null = getBrowserStorage()): OutreachTemplate[] {
  if (!storage) return []
  const raw = storage.getItem(OUTREACH_TEMPLATE_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isOutreachTemplate)
  } catch {
    return []
  }
}

export interface SaveOutreachTemplateInput {
  name: string
  channels: OutboundChannel[]
  rhythm: RhythmStep[]
  role: string
  tone: string
  authScope: TemplateAuthScope
}

export function saveOutreachTemplate(
  input: SaveOutreachTemplateInput,
  options: { storage?: StorageLike | null; now?: string; id?: string } = {},
): OutreachTemplate {
  const storage = options.storage ?? getBrowserStorage()
  const template: OutreachTemplate = {
    id: options.id ?? `user:${stableHash(`${input.name}-${options.now ?? ''}-${input.rhythm.length}`)}-${input.rhythm.length}`,
    name: input.name.trim() || '未命名模板',
    channels: input.channels.length > 0 ? input.channels : channelsOf(input.rhythm),
    rhythm: input.rhythm,
    role: input.role,
    tone: input.tone,
    authScope: input.authScope,
    builtin: false,
    createdAt: options.now ?? new Date().toISOString(),
  }
  if (storage) {
    const existing = getUserTemplates(storage).filter((t) => t.id !== template.id)
    storage.setItem(OUTREACH_TEMPLATE_STORAGE_KEY, JSON.stringify([template, ...existing]))
  }
  return template
}

export function removeOutreachTemplate(
  id: string,
  storage: StorageLike | null = getBrowserStorage(),
): OutreachTemplate[] {
  if (!storage) return []
  const remaining = getUserTemplates(storage).filter((t) => t.id !== id)
  storage.setItem(OUTREACH_TEMPLATE_STORAGE_KEY, JSON.stringify(remaining))
  return remaining
}

function isOutreachTemplate(value: unknown): value is OutreachTemplate {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string'
    && typeof record.name === 'string'
    && Array.isArray(record.rhythm)
    && Array.isArray(record.channels)
}

function stableHash(value: string): string {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return hash.toString(36)
}
