/**
 * 案例模板。
 *
 * owner 2026-08-26：「把这份案例作为一个模板，后面可以持续地被使用」、
 * 「先做几个模板，跑通以后照猫画虎就可以做更多的了」。
 *
 * 一个模板回答的是：**换一个产品要做工厂巡礼片，哪些东西是现成的、哪些必须现填。**
 *
 *   现成的：题材、通用设备（环境/老化/跌落/振动/线体）、车间空间类型、档次档位、
 *           镜头结构、合规约束。
 *   现填的：产品名与外观、真实工序清单（必须来自该产品的 SOP，不能推断）、
 *           该产品线特有的设备、客观卖点。
 *
 * 模板刻意**不包含**具体的客户、料号、产能与认证。那些是每次现填且必须有据的，
 * 固化进模板等于把一次性的事实变成了默认值，是编造的温床。
 */
import type { EquipmentAsset } from '../assets/equipment.js'
import { equipmentById, universalEquipment } from '../assets/equipment.js'
import type { FacilityTier } from '../assets/scenes.js'
import type { ProcessStep, ScreenwriterCtx } from '../video/shared.js'

export interface CaseTemplate {
  id: string
  labelZh: string
  labelEn: string
  /** 这个模板适用于什么产品。写清楚边界，避免被套用到不相关的品类上。 */
  appliesTo: string
  /** 题材 id，对应 VIDEO_GENRES。 */
  genreId: string
  /** 建议成片时长（秒）与镜头数区间。 */
  durationS: number
  /** 该产品线特有的设备 id。通用设备自动带上，不用在这里重复列。 */
  productLineEquipmentIds: string[]
  /** 该产品线常见的工序段顺序，用于在没有 SOP 时给出结构提示（不给具体工艺名）。 */
  segmentOrder: string[]
  /** 建议档次。仅作默认展示项，用户仍可改——不设死。 */
  suggestedTiers: FacilityTier[]
  /** 每次必须现填的字段，缺一个就不该开跑。 */
  requiredInputs: string[]
  /** 这个模板特有的注意事项，写进编剧提示词。 */
  cautions: string[]
}

// ── 模板 1：液冷散热器组装线 ──────────────────────────────────────────────────
// 来自本次跑通的真实案例。该产品线的关键特征是：它是**组装**不是零件制造，
// 且有别的品类没有的液路环节（测漏、注液）。
const liquidCoolingAssembly: CaseTemplate = {
  id: 'liquid-cooling-assembly',
  labelZh: '液冷散热器组装线',
  labelEn: 'liquid cooling assembly line',
  appliesTo:
    '一体式水冷、分体水冷、冷板等含密闭液路的散热产品。'
    + '前提是这条线做的是组装与测试，不含冲压、注塑、机加工等零件成型工序 ——'
    + '若客户同时自制零件，需要另配零件制造模板，不要硬塞进这一个。',
  genreId: '工厂巡礼',
  durationS: 30,
  productLineEquipmentIds: [
    'ultrasonic-welder',
    'impeller-balancer',
    'pneumatic-press-horizontal',
    'clamp-press',
    'leak-tester-d80',
    'filling-machine',
    'motor-function-tester',
    'thermal-performance-tester',
    'acoustic-booth',
    'fan-performance-tester',
    'auto-screwdriver',
    'dispenser',
  ],
  segmentOrder: [
    '泵头组装',
    '水路装配',
    '密封与注液检测',
    '马达装配',
    '性能与终检',
    '整机装配',
    '包装发运',
  ],
  suggestedTiers: ['standard', 'modern', 'transitioning'],
  requiredInputs: [
    '产品名与真实外观描述',
    '该产品的 SOP 工序清单（用 scripts/import-sop.py 从作业指导书导出）',
    '客观卖点（材质、结构、电气参数，须有据）',
  ],
  cautions: [
    '这条线是组装线，绝不出现冲压、CNC 机加工、注塑等零件成型工序',
    '液路环节是这个品类的说服力所在：测漏与注液两站务必入镜',
    '画面不得出现漏液、水渍满地——那是质量事故不是工艺展示',
  ],
}

// ── 模板 2：通用电子组装线 ────────────────────────────────────────────────────
// 只用通用能力，不含任何产品线特有设备。作为"新品类还没沉淀时"的起步模板。
const generalElectronicsAssembly: CaseTemplate = {
  id: 'general-electronics-assembly',
  labelZh: '通用电子组装线',
  labelEn: 'general electronics assembly',
  appliesTo:
    '尚未沉淀专属设备库的电子/机电组装类产品。只用通用设备与线体，'
    + '刻意不指认具体工艺，适合首次接触一个新品类时先出一版。',
  genreId: '工厂巡礼',
  durationS: 25,
  productLineEquipmentIds: [],
  segmentOrder: ['部件组装', '产线装配', '性能与终检', '包装发运'],
  suggestedTiers: ['standard', 'modern'],
  requiredInputs: ['产品名与真实外观描述', '客观卖点'],
  cautions: [
    '没有该产品的 SOP 时，一律不许写出具体工艺名，只能停留在产线、工位、检测台层面',
    '通用模板出的片子说服力有限，拿到 SOP 后应换成对应的产品线模板重出',
  ],
}

export const CASE_TEMPLATES: readonly CaseTemplate[] = [
  liquidCoolingAssembly,
  generalElectronicsAssembly,
]

export function caseTemplateById(id: string): CaseTemplate | undefined {
  return CASE_TEMPLATES.find((template) => template.id === id)
}

/** 模板会用到的全部设备 = 通用设备 + 该产品线特有设备。 */
export function equipmentForTemplate(template: CaseTemplate): EquipmentAsset[] {
  const specific = template.productLineEquipmentIds
    .map((id) => equipmentById(id))
    .filter((asset): asset is EquipmentAsset => !!asset)
  return [...universalEquipment(), ...specific]
}

export interface TemplateApplyInput {
  readonly template: CaseTemplate
  readonly subject: string
  readonly appearance?: string
  readonly sellingPoints?: string[]
  readonly brief: string
  readonly language: string
  /** 该产品的真实工序。没有就不传——模板会自动降级到"不许写具体工艺名"。 */
  readonly processSteps?: ProcessStep[]
  /** 用户选定的工厂档次。不传就不注入背景描述。 */
  readonly facilityTier?: FacilityTier
  readonly durationS?: number
}

/**
 * 把模板 + 本次输入合成编剧上下文。
 *
 * 缺少必填项时抛错而不是用默认值兜——模板的价值在于把"哪些必须现填"写清楚，
 * 悄悄兜底会让它退化成一份可以糊弄过去的默认配置。
 */
export function applyCaseTemplate(input: TemplateApplyInput): ScreenwriterCtx {
  const { template } = input
  if (!input.subject.trim()) throw new Error('CASE_TEMPLATE_MISSING_SUBJECT')
  if (!input.brief.trim()) throw new Error('CASE_TEMPLATE_MISSING_BRIEF')

  return {
    subject: input.subject,
    brief: [
      input.brief,
      `【本次使用模板】${template.labelZh}（适用范围：${template.appliesTo}）`,
      `【模板注意事项】${template.cautions.join('；')}`,
    ].join('\n'),
    language: input.language,
    durationS: input.durationS ?? template.durationS,
    ...(input.appearance ? { appearance: input.appearance } : {}),
    ...(input.sellingPoints?.length ? { sellingPoints: input.sellingPoints } : {}),
    ...(input.processSteps?.length ? { processSteps: input.processSteps } : {}),
    ...(input.facilityTier ? { facilityTier: input.facilityTier } : {}),
  }
}

/** 检查本次输入是否满足模板的必填项。返回缺失项，空数组表示可以开跑。 */
export function missingInputsFor(input: TemplateApplyInput): string[] {
  const missing: string[] = []
  if (!input.subject.trim()) missing.push('产品名与真实外观描述')
  if (input.template.productLineEquipmentIds.length > 0 && !input.processSteps?.length) {
    missing.push('该产品的 SOP 工序清单（产品线模板必须有，否则会退化成通用片）')
  }
  if (!input.sellingPoints?.length) missing.push('客观卖点')
  return missing
}
