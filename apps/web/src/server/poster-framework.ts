// ── B2B 工业海报 prompt 框架 ──────────────────────────────────────────────────
// 分层结构（效仿 AIVO prompt-framework 的分层思想，内容为 B2B 工业零部件重写，
// 不复用其电商措辞）：
//   ① 锚点层（可选）：有参考图时注入 INDUSTRIAL_PRESERVE_CLAUSE 产品外观锁定子句
//   ② 版式层：取自 poster-layouts（按渠道映射或显式覆盖）
//   ③ 市场审美层：德国=克制工业感 / 阿联酋=高质感金属光 / 越南=明快 …… 共 7 个市场
//   ④ 文字纪律层：1 主标题 + ≤3 短卖点 + 1 CTA、居中、语言锁（市场决定输出语言）
//   ⑤ 联系方式层：底部居中原样展示，不得改写/翻译/省略
//
// 语言锁与联系方式约束从原 aivo-media-api 内联 prompt 迁移而来，措辞保持不变，
// 现有针对这些约束的测试（market ⇄ language binding / contactInfo）继续成立。

import { INDUSTRIAL_PRESERVE_CLAUSE } from "./product-anchor"
import { resolveLayout, type PosterLayout } from "./poster-layouts"

// ── ③ 市场审美层 ─────────────────────────────────────────────────────────────
// 每个市场一条中英双语的审美指令。未知市场回退到通用专业工业审美，绝不省略。
export const MARKET_AESTHETICS: Record<string, string> = {
  德国:
    "市场审美（德国）：克制、理性的工业感——冷灰与钢蓝等中性色，严谨的网格秩序，工程图纸般的精确感，" +
    "拒绝花哨促销元素与夸张渐变。 MARKET AESTHETIC (Germany): restrained, rational industrial feel — " +
    "neutral steel-grey/blue palette, disciplined grid order, engineering-drawing precision, no flashy promotional gimmicks.",
  美国:
    "市场审美（美国）：直接、自信的工业商业感——高对比、粗粝真实的制造场景，强调产能规模与交付可靠性。" +
    " MARKET AESTHETIC (USA): direct, confident industrial-commercial look — high contrast, authentic gritty manufacturing scenes, " +
    "emphasis on capacity scale and delivery reliability.",
  墨西哥:
    "市场审美（墨西哥）：热情而专业的制造业审美——暖色调金属光，活力与可靠并重，避免冷淡。" +
    " MARKET AESTHETIC (Mexico): warm yet professional manufacturing aesthetic — warm-toned metallic light, energy balanced with dependability.",
  波兰:
    "市场审美（波兰）：务实的中欧工业审美——干净、明亮、功能主义，强调加工精度与标准合规。" +
    " MARKET AESTHETIC (Poland): pragmatic Central-European industrial aesthetic — clean, bright, functionalist, " +
    "emphasis on machining precision and standards compliance.",
  阿联酋:
    "市场审美（阿联酋）：高质感金属光泽——深色背景上的抛光金属与金色高光，呈现先进制造的高端感与力量感。" +
    " MARKET AESTHETIC (UAE): premium metallic sheen — polished metal and golden highlights on deep dark backgrounds, " +
    "conveying high-end advanced manufacturing and strength.",
  越南:
    "市场审美（越南）：明快清新的新兴制造审美——明亮通透的光线，轻快色彩，突出性价比与产业活力。" +
    " MARKET AESTHETIC (Vietnam): bright, fresh emerging-manufacturing aesthetic — luminous lighting, lively colors, " +
    "value-for-money and industrial vitality.",
  巴西:
    "市场审美（巴西）：饱满热情的拉美工业审美——暖色高饱和，动态有力的构图，强调合作热情与制造实力。" +
    " MARKET AESTHETIC (Brazil): full-bodied, warm Latin-American industrial aesthetic — saturated warm tones, dynamic composition, " +
    "partnership energy and manufacturing strength.",
}

const FALLBACK_AESTHETIC =
  "市场审美：专业可信的通用工业审美——干净布光、中性色、突出产品本体，无花哨元素。" +
  " MARKET AESTHETIC: professional, trustworthy generic industrial look — clean lighting, neutral palette, product-first, no gimmicks."

function marketAesthetic(market: string): string {
  return MARKET_AESTHETICS[market.trim()] ?? FALLBACK_AESTHETIC
}

export interface PosterPromptInput {
  productName: string
  market: string
  role: string
  channel: string
  /** 中文语言名，如 "德语"。 */
  languageLabel: string
  /** 英文语言名，如 "German"。 */
  languageName: string
  contactInfo?: string | null
  userPrompt?: string | null
  /** true = 本次为图生图（携带锚点参考图），注入产品外观锁定子句。 */
  hasAnchor: boolean
  /** 显式版式覆盖（poster-layouts 的 key）；缺省按渠道映射。 */
  layout?: string | null
}

/** 组装分层 B2B 工业海报 prompt。纯字符串拼接，永不抛异常。 */
export function buildPosterPrompt(input: PosterPromptInput): string {
  const layout: PosterLayout = resolveLayout(input.channel, input.layout)
  const layers: string[] = [
    // 任务定位：保留「面向<市场>市场」的既有措辞（语言锁测试依赖它）。
    `为产品「${input.productName}」创作一张面向${input.market}市场、目标受众为${input.role}的 B2B 工业产品海报，突出工业品质与精密制造，画面专业可信。`,
  ]

  // ① 锚点层：仅图生图注入，文生图路径绝不允许出现锁定子句（会让模型去找不存在的参考图）。
  if (input.hasAnchor) layers.push(INDUSTRIAL_PRESERVE_CLAUSE)

  // ② 版式层
  layers.push(`版式：${layout.composition} ${layout.compositionEn}`)

  // ③ 市场审美层
  layers.push(marketAesthetic(input.market))

  // ④ 文字纪律层：1 主标题 + ≤3 短卖点 + 1 CTA、居中、语言锁（措辞保持既有硬约束）。
  layers.push(
    "排版要求：整体居中式构图，视觉重心在画面中心；文字克制——只允许 1 句主标题、最多 3 条短卖点（每条不超过 8 个词）、1 条简短行动号召，禁止段落式说明文字，多留白。",
    "LAYOUT TEXT DISCIPLINE: centered composition, minimal text — one headline, at most 3 short bullet benefits (max 8 words each), one short call-to-action. No paragraphs, generous whitespace.",
    `画面中所有可见文字（标题、卖点、说明、CTA）必须使用${input.languageName}（${input.languageLabel}），不得出现其它语言。`,
    `CRITICAL LANGUAGE REQUIREMENT: Any visible text in the image (headline, selling points, captions, call-to-action) must be in ${input.languageName} only.`,
  )

  if (input.userPrompt) layers.push(`额外要求：${input.userPrompt}`)

  // ⑤ 联系方式层：必须原样呈现的数据，不是指令素材——显式标注不得改写/翻译/省略。
  if (input.contactInfo) {
    layers.push(`画面底部居中位置必须有联系方式区域，原样展示以下文字，不得改写、翻译或省略：「${input.contactInfo}」`)
  }

  return layers.join(" ")
}
