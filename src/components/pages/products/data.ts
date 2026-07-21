/**
 * 产品资料库页面私有数据（products.md）。
 * 产品主数据口径来自 @/data/mock（design.md §10），此处仅补充七维明细与知识条目。
 */
import type { EvidenceItem } from '@/components/shared'

/* ============================== 七维定义 ============================== */

export type DimensionKey =
  | 'facts' | 'advantages' | 'benefits' | 'roles' | 'scenarios' | 'limits' | 'credibility'

export interface DimensionDef {
  key: DimensionKey
  label: string
}

/** 七维知识结构（products.md B1） */
export const DIMENSIONS: readonly DimensionDef[] = [
  { key: 'facts', label: '事实证据' },
  { key: 'advantages', label: '能力优势' },
  { key: 'benefits', label: '客户收益' },
  { key: 'roles', label: '适用角色' },
  { key: 'scenarios', label: '应用场景' },
  { key: 'limits', label: '限制条件' },
  { key: 'credibility', label: '可信度' },
] as const

/** 各产品七维完成度（gear 为 products.md A2 给定值；其余按 mock 可信度口径推导） */
export const DIMENSION_SCORES: Record<string, Record<DimensionKey, number>> = {
  gear: { facts: 96, advantages: 94, benefits: 92, roles: 88, scenarios: 90, limits: 85, credibility: 92 },
  buckle: { facts: 94, advantages: 93, benefits: 91, roles: 87, scenarios: 89, limits: 84, credibility: 90 },
  busbar: { facts: 92, advantages: 91, benefits: 89, roles: 85, scenarios: 87, limits: 81, credibility: 88 },
  mold: { facts: 95, advantages: 93, benefits: 92, roles: 89, scenarios: 90, limits: 85, credibility: 91 },
}

/** 列表卡更新时间（gear 为 products.md 给定「2 小时前」） */
export const PRODUCT_UPDATED_AT: Record<string, string> = {
  gear: '2 小时前',
  buckle: '5 小时前',
  busbar: '昨天 18:42',
  mold: '3 天前',
}

/** 档案头标签 chips（products.md B0，按产品给） */
export const PRODUCT_TAGS: Record<string, readonly string[]> = {
  gear: ['精密冲压', 'DC04 钢', 'IATF16949', '月产能 800 万件'],
  buckle: ['精密冲压', 'SAPH440 钢', 'IATF16949', '零缺陷交付'],
  busbar: ['新能源', '铜铝复合', '绝缘涂层', '折弯成型'],
  mold: ['服务类', '级进模', '48h 打样', '模具寿命 1,200 万次'],
}

/** 档案头 caption 的来源资料份数 */
export const PRODUCT_SOURCE_COUNT: Record<string, number> = {
  gear: 12, buckle: 9, busbar: 8, mold: 7,
}

/* ============================== 知识条目 ============================== */

export interface KnowledgeEntry {
  id: string
  /** 条目可溯源证据（EvidenceChip Popover 内容） */
  evidence: readonly EvidenceItem[]
  /** 置信度徽章数值 */
  confidence: number
  title: string
  body: string
  /** 编辑态标记：人工修订 */
  revised?: boolean
}

const T = '2025-01-08 14:22'

/** 齿板（gear）七维知识条目：能力优势 4 条为 products.md B1 原文 */
const GEAR_KNOWLEDGE: Record<DimensionKey, readonly KnowledgeEntry[]> = {
  facts: [
    {
      id: 'g-f1', confidence: 98, title: 'IATF16949:2016 质量体系认证',
      body: '证书编号 IATF-0482391，覆盖精密冲压件与精冲模具的设计、制造全流程，有效期至 2026-09。',
      evidence: [
        { file: '《IATF16949 证书扫描件.pdf》', type: 'pdf', summary: 'IATF16949:2016 认证，编号 IATF-0482391，有效期至 2026-09，认证范围含精冲齿板。', confidence: 98, time: T },
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '质量手册引用 IATF16949 体系条款，PPAP 提交等级 Level 3。', confidence: 94, time: T },
      ],
    },
    {
      id: 'g-f2', confidence: 96, title: 'DC04 钢材料检测合格',
      body: '抗拉强度 ≥440MPa，屈服强度 130-210MPa，延伸率 ≥38%，批次检测全数合格。',
      evidence: [
        { file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf', summary: 'DC04 钢抗拉强度 ≥440MPa，屈服强度 130-210MPa，符合 EN 10130 标准。', confidence: 96, time: T },
      ],
    },
    {
      id: 'g-f3', confidence: 91, title: '对德出口 48 批次零索赔',
      body: '2023-2024 年对德国出口精冲件 48 批次，平均交付周期 21 天，零批次质量索赔。',
      evidence: [
        { file: '海关出口记录 2023-2024', type: 'record', summary: '2023-2024 对德出口精冲件 48 批次，平均交付 21 天，零批次质量索赔。', confidence: 91, time: '2025-01-08 14:25' },
      ],
    },
  ],
  advantages: [
    {
      id: 'g-a1', confidence: 96, title: '全断面光洁剪切，无撕裂带',
      body: '精冲工艺实现剪切面光洁度 Ra0.4-0.8，免去二次机加工，齿形精度达 IT7-IT8 级。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12', summary: '精冲剪切面粗糙度 Ra0.4-0.8μm，全断面光洁剪切，无撕裂带。', confidence: 96, time: T },
        { file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf', summary: '抗拉强度 ≥440MPa，材料塑性满足全断面精冲要求。', confidence: 92, time: T },
        { file: '企业官网介绍视频', type: 'video', locator: '00:42 帧', summary: '800T 精冲机实拍画面，齿板断面特写无毛刺。', confidence: 88, time: '2025-01-08 14:31' },
      ],
    },
    {
      id: 'g-a2', confidence: 94, title: '齿板厚度 4-10mm 稳定量产',
      body: '9 台 250-800T 精冲压力机，月产能 800 万件，CPK≥1.67。',
      evidence: [
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '9 台 250-800T 精冲压力机，月产能 800 万件，关键尺寸 CPK≥1.67。', confidence: 94, time: '2025-01-08 14:26' },
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '齿板厚度覆盖 4-10mm，公差带 ±0.02mm。', confidence: 92, time: T },
      ],
    },
    {
      id: 'g-a3', confidence: 91, title: '材料利用率提升 18%',
      body: '级进模排样优化，相比传统冲压单件材料损耗降低 18%。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '级进模排样优化方案，材料利用率提升 18%，单件损耗显著下降。', confidence: 91, time: T },
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '2024 年单位材料成本同比下降 11.2%，主要来自排样优化。', confidence: 89, time: '2025-01-08 14:27' },
      ],
    },
    {
      id: 'g-a4', confidence: 89, title: '48 小时快速打样',
      body: '自有模具车间，打样周期较行业平均缩短 60%。',
      evidence: [
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '自有模具车间，48 小时快速打样，打样周期较行业平均缩短 60%。', confidence: 89, time: '2025-01-08 14:27' },
      ],
    },
  ],
  benefits: [
    {
      id: 'g-b1', confidence: 93, title: '免去二次机加工，单件成本降 22%',
      body: '精冲齿板直接装配，省去拉削/磨削两道工序，客户侧单件综合成本降低 22%。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12', summary: '免机加工直接装配，客户实测单件综合成本降低 22%。', confidence: 93, time: T },
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '典型客户成本案例：齿板工序由 5 道减至 3 道。', confidence: 90, time: '2025-01-08 14:28' },
      ],
    },
    {
      id: 'g-b2', confidence: 92, title: '准时交付率 98.6%，供应链零断点',
      body: '2024 年准时交付率 98.6%，安全库存双仓布局，旺季不断供。',
      evidence: [
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '2024 年准时交付率 98.6%，宁波/太仓双仓安全库存。', confidence: 92, time: '2025-01-08 14:28' },
        { file: '海关出口记录 2023-2024', type: 'record', summary: '48 批次出口全部按约定窗口发运，无延误记录。', confidence: 90, time: '2025-01-08 14:29' },
      ],
    },
    {
      id: 'g-b3', confidence: 90, title: '通过 3 家欧洲 Tier1 审核',
      body: '已通过 3 家欧洲 Tier1 供应商审核，导入周期缩短至 6 周。',
      evidence: [
        { file: '《IATF16949 证书扫描件.pdf》', type: 'pdf', summary: '体系认证 + 3 家欧洲 Tier1 审核通过记录。', confidence: 90, time: T },
        { file: '海关出口记录 2023-2024', type: 'record', summary: '对德/波出口记录佐证 Tier1 供应链实际运行。', confidence: 88, time: '2025-01-08 14:29' },
      ],
    },
  ],
  roles: [
    {
      id: 'g-r1', confidence: 90, title: '采购负责人',
      body: '关注成本确定性与供应安全：月产能 800 万件、准时交付率 98.6%、双仓安全库存。',
      evidence: [
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '月产能 800 万件、准时交付率 98.6%，供应风险低。', confidence: 90, time: T },
      ],
    },
    {
      id: 'g-r2', confidence: 92, title: '工程师',
      body: '关注装配精度与工艺兼容：IT7-IT8 齿形精度、Ra0.4-0.8 剪切面，免机加工直接装配。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12', summary: 'IT7-IT8 级齿形精度，Ra0.4-0.8 剪切面光洁度。', confidence: 92, time: T },
        { file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf', summary: 'DC04 材料性能满足调角器核心工况。', confidence: 91, time: T },
      ],
    },
    {
      id: 'g-r3', confidence: 88, title: '企业高管',
      body: '关注替代进口与总拥有成本：同等精度下综合成本降低 22%，国产化替代成熟方案。',
      evidence: [
        { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '替代进口方案：同等精度综合成本降低 22%，已通过 3 家欧洲 Tier1 审核。', confidence: 88, time: T },
      ],
    },
    {
      id: 'g-r4', confidence: 84, title: '经销商',
      body: '关注品类通用性与供货弹性：齿板覆盖主流调角器型号 26 款，支持安全库存代管。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '齿板适配主流调角器型号 26 款，支持经销商安全库存代管。', confidence: 84, time: T },
      ],
    },
  ],
  scenarios: [
    {
      id: 'g-s1', confidence: 95, title: '汽车座椅调角器',
      body: '核心应用场景，适配主流调角器型号 26 款，年配套量超 2,000 万件。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12', summary: '调角器齿板年配套量超 2,000 万件，适配 26 款主流型号。', confidence: 95, time: T },
      ],
    },
    {
      id: 'g-s2', confidence: 91, title: '安全带预紧器',
      body: '齿板用于预紧器传动机构，剪切面光洁度满足高频啮合工况。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '预紧器传动齿板，高频啮合工况下寿命达标。', confidence: 91, time: T },
      ],
    },
    {
      id: 'g-s3', confidence: 87, title: '新能源座椅骨架',
      body: '适配新能源车型轻量化座椅骨架，DC04 高强钢减重 12%。',
      evidence: [
        { file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf', summary: 'DC04 高强钢方案实现骨架减重 12%，强度达标。', confidence: 87, time: T },
      ],
    },
  ],
  limits: [
    {
      id: 'g-l1', confidence: 97, title: '最小订购量 50,000 件',
      body: '精冲模具投入成本高，MOQ 50,000 件起订，打样阶段支持 500 件小批验证。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '商务条款：MOQ 50,000 件，打样支持 500 件小批验证。', confidence: 97, time: T },
      ],
    },
    {
      id: 'g-l2', confidence: 95, title: '仅接 DC04 / SAPH440 等指定牌号',
      body: '材料限定 DC04、SAPH440 等已通过工艺验证的牌号，特殊材料需重新验证。',
      evidence: [
        { file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf', summary: '工艺验证牌号清单：DC04、SAPH440，特殊材料需 6 周验证周期。', confidence: 95, time: T },
      ],
    },
  ],
  credibility: [
    {
      id: 'g-c1', confidence: 96, title: '全档案证据覆盖率 96%',
      body: '128 条知识点中 123 条已绑定原始资料证据，覆盖率 96%，剩余 5 条已标记待补全。',
      evidence: [
        { file: '《精冲工艺产品手册.pdf》', type: 'pdf', summary: '证据绑定审计：123/128 条已溯源，覆盖率 96%。', confidence: 96, time: '2025-01-14 09:32' },
      ],
    },
    {
      id: 'g-c2', confidence: 95, title: '人工复核完成 122/128 条',
      body: '张睿团队已完成 122 条人工复核，6 条待复核，复核通过率 98.4%。',
      evidence: [
        { file: '《IATF16949 证书扫描件.pdf》', type: 'pdf', summary: '人工复核台账：122/128 条完成，通过率 98.4%。', confidence: 95, time: '2025-01-14 09:33' },
      ],
    },
    {
      id: 'g-c3', confidence: 92, title: '三重交叉验证机制',
      body: '资料解析、海关记录、客户回访三重交叉验证，冲突数据自动降级并提醒人工介入。',
      evidence: [
        { file: '海关出口记录 2023-2024', type: 'record', summary: '海关记录与白皮书产能数据交叉一致，无冲突项。', confidence: 92, time: '2025-01-14 09:34' },
      ],
    },
  ],
}

/** 通用知识条目模板（其余 3 个产品复用结构，保持演示完整） */
function buildGenericKnowledge(productId: string, focus: string): Record<DimensionKey, readonly KnowledgeEntry[]> {
  const s = DIMENSION_SCORES[productId]
  const ev = (conf: number): readonly EvidenceItem[] => [
    { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12', summary: `${focus}相关工艺参数与质量记录，源自产品手册结构化提取。`, confidence: conf, time: T },
    { file: '《IATF16949 证书扫描件.pdf》', type: 'pdf', summary: 'IATF16949 体系覆盖该产品的设计与制造全流程。', confidence: Math.max(80, conf - 3), time: T },
  ]
  return {
    facts: [
      { id: `${productId}-f1`, confidence: s.facts, title: 'IATF16949 体系内生产', body: `${focus}全流程在 IATF16949 体系内运行，PPAP Level 3 交付。`, evidence: ev(s.facts) },
      { id: `${productId}-f2`, confidence: s.facts - 4, title: '批次检测全数合格', body: '2024 年出厂批次关键尺寸全检合格，无客户退货记录。', evidence: ev(s.facts - 4).slice(0, 1) },
    ],
    advantages: [
      { id: `${productId}-a1`, confidence: s.advantages, title: '精冲一次成型，免二次加工', body: `${focus}采用精冲一次成型工艺，尺寸稳定，CPK≥1.67。`, evidence: ev(s.advantages) },
      { id: `${productId}-a2`, confidence: s.advantages - 5, title: '规模化稳定交付', body: '多工位级进产线，产能冗余 30%，旺季交付无波动。', evidence: ev(s.advantages - 5).slice(0, 1) },
    ],
    benefits: [
      { id: `${productId}-b1`, confidence: s.benefits, title: '综合成本降低 22%', body: '同等精度下，替代进口方案综合成本降低 22%。', evidence: ev(s.benefits) },
      { id: `${productId}-b2`, confidence: s.benefits - 4, title: '准时交付率 98.6%', body: '2024 年准时交付率 98.6%，双仓安全库存保障。', evidence: ev(s.benefits - 4).slice(0, 1) },
    ],
    roles: [
      { id: `${productId}-r1`, confidence: s.roles, title: '采购负责人', body: '成本确定性 + 供应安全：产能冗余、双仓库存、零索赔记录。', evidence: ev(s.roles).slice(0, 1) },
      { id: `${productId}-r2`, confidence: s.roles - 2, title: '工程师', body: '工艺参数全开放，支持联合评审与 PPAP 文件包交付。', evidence: ev(s.roles - 2).slice(0, 1) },
      { id: `${productId}-r3`, confidence: s.roles - 4, title: '企业高管', body: '替代进口成熟方案，已通过 3 家欧洲 Tier1 审核。', evidence: ev(s.roles - 4).slice(0, 1) },
    ],
    scenarios: [
      { id: `${productId}-s1`, confidence: s.scenarios, title: '汽车安全系统', body: `${focus}广泛应用于汽车安全系统核心结构件。`, evidence: ev(s.scenarios).slice(0, 1) },
      { id: `${productId}-s2`, confidence: s.scenarios - 5, title: '新能源与工业装备', body: '拓展至新能源与工业装备场景，验证案例充足。', evidence: ev(s.scenarios - 5).slice(0, 1) },
    ],
    limits: [
      { id: `${productId}-l1`, confidence: s.limits + 6, title: '最小订购量 50,000 件', body: 'MOQ 50,000 件起订，打样阶段支持小批验证。', evidence: ev(s.limits + 6).slice(0, 1) },
      { id: `${productId}-l2`, confidence: s.limits, title: '指定材料牌号', body: '仅接已通过工艺验证的材料牌号，特殊材料需重新验证。', evidence: ev(s.limits).slice(0, 1) },
    ],
    credibility: [
      { id: `${productId}-c1`, confidence: s.credibility, title: `证据覆盖率 ${s.credibility + 4 > 100 ? 100 : s.credibility + 4}%`, body: '知识点均已绑定原始资料证据，未绑定条目已标记待补全。', evidence: ev(s.credibility).slice(0, 1) },
      { id: `${productId}-c2`, confidence: s.credibility - 3, title: '人工复核进行中', body: '张睿团队按周复核新增知识点，复核通过率 98.4%。', evidence: ev(s.credibility - 3).slice(0, 1) },
    ],
  }
}

export const PRODUCT_KNOWLEDGE: Record<string, Record<DimensionKey, readonly KnowledgeEntry[]>> = {
  gear: GEAR_KNOWLEDGE,
  buckle: buildGenericKnowledge('buckle', '安全带锁扣精冲组件'),
  busbar: buildGenericKnowledge('busbar', '新能源电池连接排'),
  mold: buildGenericKnowledge('mold', '精冲模具定制服务'),
}

/* ============================== 价值主张生成器（products.md B3 原文） ============================== */

export type RoleKey = 'buyer' | 'engineer' | 'executive' | 'dealer'

export interface RoleOption {
  key: RoleKey
  label: string
}

export const ROLE_OPTIONS: readonly RoleOption[] = [
  { key: 'buyer', label: '采购负责人' },
  { key: 'engineer', label: '工程师' },
  { key: 'executive', label: '企业高管' },
  { key: 'dealer', label: '经销商' },
] as const

export const MARKET_OPTIONS = ['德国', '美国', '墨西哥', '波兰', '阿联酋', '越南', '巴西'] as const

export const TONE_OPTIONS = ['专业严谨', '简洁直接', '关系导向'] as const

export interface ValueProp {
  roleKey: RoleKey
  roleLabel: string
  title: string
  body: string
  evidence: readonly EvidenceItem[]
}

/** 三张结果卡文案（products.md B3 给定原文） */
export const VALUE_PROPS: readonly ValueProp[] = [
  {
    roleKey: 'buyer', roleLabel: '采购版',
    title: '稳定交付 + 成本确定性',
    body: '800 万件月产能与 98.6% 准时交付率，让精密冲压件不再是你供应链上的风险项。',
    evidence: [
      { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '月产能 800 万件，2024 年准时交付率 98.6%。', confidence: 94, time: T },
      { file: '海关出口记录 2023-2024', type: 'record', summary: '对德出口 48 批次零延误、零质量索赔。', confidence: 91, time: '2025-01-08 14:29' },
    ],
  },
  {
    roleKey: 'engineer', roleLabel: '工程师版',
    title: '免机加工的齿形精度',
    body: 'IT7-IT8 级精冲齿板直接装配，为你的座椅调角器减少 2 道工序。',
    evidence: [
      { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12', summary: 'IT7-IT8 级齿形精度，Ra0.4-0.8 剪切面，免机加工直接装配。', confidence: 96, time: T },
      { file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf', summary: 'DC04 材料性能满足调角器核心工况要求。', confidence: 92, time: T },
    ],
  },
  {
    roleKey: 'executive', roleLabel: '高管版',
    title: '替代进口的中国方案',
    body: '同等精度下综合成本降低 22%，已通过 3 家欧洲 Tier1 审核。',
    evidence: [
      { file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6', summary: '替代进口方案：综合成本降低 22%，通过 3 家欧洲 Tier1 审核。', confidence: 90, time: T },
      { file: '《IATF16949 证书扫描件.pdf》', type: 'pdf', summary: 'IATF16949 体系认证，审核记录齐备。', confidence: 88, time: T },
    ],
  },
] as const

/** 经销商版（选择经销商角色时替换第三张卡） */
export const DEALER_PROP: ValueProp = {
  roleKey: 'dealer', roleLabel: '经销商版',
  title: '全型号覆盖 + 供货弹性',
  body: '齿板适配主流调角器型号 26 款，安全库存代管，让分销网络不断货、不压货。',
  evidence: [
    { file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18', summary: '适配主流调角器型号 26 款，支持经销商安全库存代管。', confidence: 84, time: T },
  ],
}
