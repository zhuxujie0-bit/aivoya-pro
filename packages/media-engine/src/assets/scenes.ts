/**
 * 车间背景资产库 + 工厂档次。
 *
 * 两件事在这里合并解决：
 *
 * ① 背景要与工序匹配。泵头组装是防尘洁净工位，包装是开阔物流区，两者的地面、照明、
 *    货架密度完全不同。让模型每次自由发挥，同一条片子里的车间会前后不像一个地方。
 *
 * ② 工厂档次由用户自己选（owner 2026-08-25 提出，见知识库
 *    AIVOYA-DECISION-20260825-BROCHURE-V1-GAPS-001 灵感2）。owner 原话：
 *    「一方面是澄清，一方面是宣传，要看使用者的心理，交给他自己选择。」
 *    素材是生成的，与其替客户决定他的厂看起来多新，不如让他自己认领——
 *    这既解决虚构厂房的真实性问题，也把选择权交回用户。
 *
 * 档次只改「这个空间看起来什么样」，不改工序、不改设备形态、不改检测项。
 * 一个老厂和一个智能厂做同一道超声焊接，动作是一样的。
 */

/** 工厂档次。选项与 owner 提出的五档一致。 */
export type FacilityTier =
  | 'legacy'        // 老旧传统
  | 'standard'      // 中等
  | 'modern'        // 新厂
  | 'smart'         // 智能
  | 'transitioning' // 转型中

export interface FacilityTierProfile {
  tier: FacilityTier
  labelZh: string
  labelEn: string
  /** 给用户看的一句话，用于选择界面。不带褒贬——每一档都有它的买家。 */
  hint: string
  /** 注入生图提示词的环境特征。 */
  ambience: string
  /** 这一档不该出现什么。防止档次被模型自动"美化"成千篇一律的科幻厂。 */
  neverShow: string[]
}

export const FACILITY_TIERS: readonly FacilityTierProfile[] = [
  {
    tier: 'legacy',
    labelZh: '老旧传统',
    labelEn: 'established / traditional',
    hint: '设备年头长、以人工为主，靠的是老师傅的手艺与稳定的老客户',
    ambience:
      '水磨石或旧环氧地面有使用痕迹，日光灯管照明偏暖偏黄，设备外壳有年份感的漆面磨损，'
      + '工位以手工台为主，物料用木托盘与铁架，墙面贴着手写生产看板',
    neverShow: ['全新设备', '大面积白色洁净墙面', '机械臂', 'AGV', '大屏数据看板'],
  },
  {
    tier: 'standard',
    labelZh: '中等',
    labelEn: 'standard',
    hint: '主流配置，半自动为主，该有的都有，不追求最新',
    ambience:
      '环氧地面干净但有轻微磨损，LED 面板灯均匀照明，半自动设备与手工工位交替排列，'
      + '塑料周转箱与标准料架，工位挂着打印的作业指导书',
    neverShow: ['整条无人产线', '全息投影', '过度未来感的灯光'],
    // 中等档最容易被模型自动升格成新厂，所以要写死禁止项。
  },
  {
    tier: 'modern',
    labelZh: '新厂',
    labelEn: 'newly built',
    hint: '近年新建，产线整齐、照明明亮，适合强调产能与规范',
    ambience:
      '浅色环氧地面反光均匀无磨损，高顶棚配大面积 LED 照明，设备排列成行、间距一致，'
      + '标线清晰，物料区标识规范，整体明亮开阔',
    neverShow: ['地面油污', '杂乱堆放的物料', '临时拉线'],
  },
  {
    tier: 'smart',
    labelZh: '智能',
    labelEn: 'smart / automated',
    hint: '自动化与数据化程度高，适合强调一致性与可追溯',
    ambience:
      '自动化产线连续贯通，机械臂与传送带协同，AGV 在标线通道内移动，'
      + '产线端有实时数据看板显示节拍与良率趋势，照明冷白均匀',
    neverShow: ['数据看板上出现可读的具体产能或良率数字', '科幻蓝光', '全息界面'],
    // 看板可以有，但数字不能读出来——那是最容易被当成产能承诺的地方。
  },
  {
    tier: 'transitioning',
    labelZh: '转型中',
    labelEn: 'upgrading',
    hint: '新旧并存，一部分工序已自动化、一部分还是人工，正在改造',
    ambience:
      '同一车间里新旧设备并存：一侧是新装的自动化工位，另一侧仍是传统手工台，'
      + '地面有新旧环氧的分界，部分区域围着改造施工的隔离带',
    neverShow: ['全新统一的产线', '完全没有旧设备的画面'],
  },
]

export function tierProfile(tier: FacilityTier): FacilityTierProfile {
  const found = FACILITY_TIERS.find((profile) => profile.tier === tier)
  if (!found) throw new Error(`UNKNOWN_FACILITY_TIER:${tier}`)
  return found
}

/** 车间空间类型。与工序段对应，不与具体产品绑定。 */
export type WorkshopKind =
  | 'sub-assembly'    // 部件组装（泵头、叶轮这类精细工位）
  | 'line-assembly'   // 产线装配
  | 'liquid-station'  // 液路与注液工位
  | 'test-lab'        // 测试与检测
  | 'burn-in'         // 老化区
  | 'packaging'       // 包装线
  | 'warehouse'       // 成品仓储

export interface WorkshopScene {
  kind: WorkshopKind
  labelZh: string
  labelEn: string
  /** 与档次无关的空间固有特征：布局、工位密度、必备设施。 */
  layout: string
  /** 该空间常见的工序段名，用于从工序自动选背景。 */
  segments: string[]
}

export const WORKSHOP_SCENES: readonly WorkshopScene[] = [
  {
    kind: 'sub-assembly',
    labelZh: '部件组装工位',
    labelEn: 'sub-assembly station',
    layout: '独立工位成排，工位上方有局部照明与防静电措施，台面铺防静电垫，小零件用分格盒',
    segments: ['泵头组装'],
  },
  {
    kind: 'line-assembly',
    labelZh: '产线装配区',
    labelEn: 'assembly line',
    layout: '传送带贯穿，两侧工位对称分布，工位间有在制品缓存位，线体上方有工位编号牌',
    segments: ['马达装配', '整机装配'],
  },
  {
    kind: 'liquid-station',
    labelZh: '液路与注液工位',
    labelEn: 'liquid circuit and filling station',
    layout: '带接液盘的工位，地面做防滑与排水处理，气路与液路管线沿工位走线，旁边配电子秤',
    segments: ['水路装配', '密封与注液检测'],
  },
  {
    kind: 'test-lab',
    labelZh: '测试与检测区',
    labelEn: 'test and inspection area',
    layout: '仪器台成排，每台配上位机屏幕，工位相对安静整洁，与产线之间有隔断或标线分区',
    segments: ['性能与终检'],
  },
  {
    kind: 'burn-in',
    labelZh: '老化区',
    labelEn: 'burn-in area',
    layout: '多层老化架或烤箱排列，产品通电排布，线束沿层板整齐走线，区域内温度略高',
    segments: ['性能与终检'],
  },
  {
    kind: 'packaging',
    labelZh: '包装线',
    labelEn: 'packaging line',
    layout: '折盒、贴标、覆膜、封箱机沿线依次排布，末端接输送到码垛区',
    segments: ['包装发运', '标识与追溯'],
  },
  {
    kind: 'warehouse',
    labelZh: '成品仓储区',
    labelEn: 'finished-goods warehouse',
    layout: '高位货架成排，通道宽阔可通叉车，货位有标识牌，成品码放在托盘上缠绕膜固定',
    segments: ['包装发运'],
  },
]

export function sceneForSegment(segment: string): WorkshopScene | undefined {
  return WORKSHOP_SCENES.find((scene) => scene.segments.includes(segment))
}

/**
 * 把「空间类型 + 工厂档次」合成一段生图提示词片段。
 *
 * 空间决定布局，档次决定质感——两者正交，所以任何一档都能配任何一个空间。
 */
export function renderSceneBlock(scene: WorkshopScene, tier: FacilityTier): string {
  const profile = tierProfile(tier)
  return (
    `【场景·${scene.labelZh}（${profile.labelZh}档）】`
    + `空间布局：${scene.layout}。`
    + `环境质感：${profile.ambience}。`
    + `绝不出现：${profile.neverShow.join('、')}。`
  )
}

/**
 * 生成给用户看的档次选项。
 *
 * 刻意不带推荐值——owner 的原则是把选择权交回用户，默认值等于替他做了决定。
 */
export function facilityTierOptions(): { value: FacilityTier, label: string, hint: string }[] {
  return FACILITY_TIERS.map((profile) => ({
    value: profile.tier,
    label: profile.labelZh,
    hint: profile.hint,
  }))
}
