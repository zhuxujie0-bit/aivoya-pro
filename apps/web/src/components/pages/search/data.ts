/**
 * 客户搜索页面私有数据（search.md）。
 * 公司主数据口径来自 @/data/mock（design.md §10 客户表），此处补充匹配理由/切入点/详情。
 */

/* ============================== 搜索策略 ============================== */

export interface SearchStrategy {
  /** 目标画像 */
  industry: string
  role: string
  scale: string
  region: string
  /** 关键词矩阵：德语 / 英语 / 其他语种 */
  keywordsDe: readonly string[]
  keywordsEn: readonly string[]
  /** 限定词 */
  qualifier: string
  /** 结果集（mock 客户 id，按匹配度排序展示） */
  resultIds: readonly string[]
}

const DEFAULT_KEYWORDS_DE = [
  'Sitzsysteme Hersteller',
  'Feinschneidteile Zulieferer',
  'Automotive Sitzverstellung Einkauf',
  'Tier-1 Sitzkomponenten',
] as const
const DEFAULT_KEYWORDS_EN = [
  'seat recliner stamping parts',
  'automotive seating supplier',
  'fineblanking parts supplier',
] as const

const DEFAULT_STRATEGY: SearchStrategy = {
  industry: '汽车座椅/内饰系统',
  role: '采购负责人/供应链总监',
  scale: '年营收 €50M+',
  region: '德国、波兰',
  keywordsDe: DEFAULT_KEYWORDS_DE,
  keywordsEn: DEFAULT_KEYWORDS_EN,
  qualifier: '+IATF16949 -aftermarket',
  resultIds: ['bayern', 'rheinland', 'meridian', 'aurora', 'norteno', 'polauto'],
}

/** 根据自然语言查询生成搜索策略（默认口径见 search.md Section 2） */
export function buildStrategy(query: string): SearchStrategy {
  if (/墨西哥/.test(query)) {
    return {
      ...DEFAULT_STRATEGY,
      industry: '汽配经销网络',
      role: '总经理/采购决策人',
      scale: '年营收 $20M+',
      region: '墨西哥',
      keywordsDe: [],
      keywordsEn: [
        'autopartes distribuidor México',
        'estampado metálico proveedor',
        'Mexico auto parts importer China',
      ],
      qualifier: '+importador -aftermarket retail',
      resultIds: ['norteno', 'gulf', 'meridian', 'bayern', 'polauto', 'mekong'],
    }
  }
  if (/美国|Tier1|Tier-1/i.test(query)) {
    return {
      ...DEFAULT_STRATEGY,
      industry: 'Tier1 内饰系统',
      role: '采购总监/高级采购',
      scale: '年营收 $80M+',
      region: '美国',
      keywordsDe: [],
      keywordsEn: [
        'Tier-1 automotive interiors sourcing',
        'seat structure stamping supplier',
        'IATF16949 fineblanking partner',
      ],
      qualifier: '+IATF16949 -broker',
      resultIds: ['meridian', 'bayern', 'aurora', 'rheinland', 'norteno', 'polauto'],
    }
  }
  if (/阿联酋|海湾|中东/.test(query)) {
    return {
      ...DEFAULT_STRATEGY,
      industry: '汽配贸易/分销',
      role: '创始人/贸易决策人',
      scale: '年营收 $10M+',
      region: '阿联酋',
      keywordsDe: [],
      keywordsEn: [
        'auto parts trader Dubai',
        'Gulf automotive parts distributor',
        'China auto parts import UAE',
      ],
      qualifier: '+GCC re-export',
      resultIds: ['gulf', 'norteno', 'polauto', 'bayern', 'meridian', 'mekong'],
    }
  }
  if (/越南|模具外协/.test(query)) {
    return {
      ...DEFAULT_STRATEGY,
      industry: '本土精密制造',
      role: '工程主管/技术负责人',
      scale: '年营收 $15M+',
      region: '越南',
      keywordsDe: [],
      keywordsEn: [
        'Vietnam precision stamping manufacturer',
        'mold outsourcing Vietnam automotive',
        'fineblanking die maker Vietnam',
      ],
      qualifier: '+mold outsourcing -trading',
      resultIds: ['mekong', 'rheinland', 'bayern', 'meridian', 'polauto', 'aurora'],
    }
  }
  return DEFAULT_STRATEGY
}

/* ============================== 搜索源 ============================== */

export interface SearchSource {
  key: string
  label: string
}

export const SEARCH_SOURCES: readonly SearchSource[] = [
  { key: 'google', label: 'Google Search' },
  { key: 'maps', label: 'Google Maps' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'apollo', label: 'Apollo' },
] as const

/** 搜索执行统计（进度卡计数终点） */
export const SEARCH_STATS = { found: 218, deduped: 37, remainSeconds: 92 } as const

/* ============================== 结果档案（匹配理由 / 切入点 / 详情抽屉） ============================== */

export interface ContactInfo {
  name: string
  title: string
  channel: 'email' | 'linkedin'
  value: string
  verified: boolean
}

export interface SignalItem {
  date: string
  text: string
}

export interface ResultProfile {
  /** 员工数（caption 展示） */
  employees: string
  /** 匹配理由 ×3 */
  reasons: readonly [string, string, string]
  /** 推荐切入点 */
  entryPoint: string
  /** 欧洲点阵地图网格坐标（97×38 同源），非欧洲公司为 null */
  europeGrid: readonly [number, number] | null
  /** Drawer：公司画像 */
  website: string
  city: string
  revenue: string
  intro: string
  tags: readonly string[]
  contacts: readonly ContactInfo[]
  signals: readonly SignalItem[]
  valuePoint: string
  channelAdvice: string
}

export const RESULT_PROFILES: Record<string, ResultProfile> = {
  bayern: {
    employees: '850 人',
    reasons: ['IATF16949 体系内供应商寻源', '官网发布精冲件招标信息', '近 12 个月有中国采购记录（海关）'],
    entryPoint: '建议以『免机加工齿形精度』切入工程团队，抄送采购总监',
    europeGrid: [48, 9],
    website: 'bayern-sitz.de',
    city: '德国 · 斯图加特',
    revenue: '€126M',
    intro: '德系座椅系统制造商，为大众、宝马配套调角器与座椅骨架，欧洲 4 座工厂，正在推进中国供应商多元化。',
    tags: ['座椅系统', 'Tier1', '德系'],
    contacts: [
      { name: 'Stefan Wagner', title: 'Einkaufsleiter（采购总监）', channel: 'email', value: 's.wagner@bayern-sitz.de', verified: false },
      { name: 'Markus Braun', title: '工程总监', channel: 'linkedin', value: 'linkedin.com/in/mbraun-seat', verified: true },
    ],
    signals: [
      { date: '2025-01', text: '官网发布供应商寻源公告' },
      { date: '2024-11', text: '海关记录：自宁波进口冲压件 3 票' },
      { date: '2024-09', text: '招聘「采购工程师（冲压方向）」' },
      { date: '2024-06', text: '扩建捷克工厂新闻' },
    ],
    valuePoint: '免机加工齿形精度 + 48h 快速打样',
    channelAdvice: 'Email 首选 · 德语',
  },
  rheinland: {
    employees: '420 人',
    reasons: ['精冲模具用户，外协需求明确', '官网展示模具产线扩建计划', '近 12 个月自中国进口模具配件 2 票'],
    entryPoint: '建议以『48 小时快速打样 + 模具寿命数据』切入技术总监',
    europeGrid: [47, 7],
    website: 'rheinland-werkzeugbau.de',
    city: '德国 · 杜塞尔多夫',
    revenue: '€58M',
    intro: '鲁尔区模具与冲压件制造商，精冲模具自用比例高，模具维护与外协采购需求稳定增长。',
    tags: ['模具用户', '精冲工艺', '德系'],
    contacts: [
      { name: 'Jonas Weber', title: '技术总监', channel: 'email', value: 'j.weber@rheinland-wb.de', verified: false },
      { name: 'Petra Hoffmann', title: '采购经理', channel: 'linkedin', value: 'linkedin.com/in/phoffmann-rw', verified: true },
    ],
    signals: [
      { date: '2024-12', text: '官网发布模具产线扩建计划' },
      { date: '2024-10', text: '海关记录：自中国进口模具配件 2 票' },
      { date: '2024-08', text: '参加斯图加特模具展并关注精冲议题' },
      { date: '2024-05', text: '招聘「模具维护工程师」' },
    ],
    valuePoint: '48h 快速打样 + 模具寿命 1,200 万次',
    channelAdvice: 'Email 首选 · 德语',
  },
  meridian: {
    employees: '2,300 人',
    reasons: ['Tier1 内饰供应商，锁扣件寻源', 'IATF16949 供应商准入要求匹配', '近 6 个月有亚洲采购记录'],
    entryPoint: '建议以『锁扣组件零缺陷交付记录』切入高级采购',
    europeGrid: null,
    website: 'meridian-interiors.com',
    city: '美国 · 底特律',
    revenue: '$410M',
    intro: '北美 Tier1 内饰供应商，覆盖座椅总成与安全带组件，墨西哥/美国 6 座工厂，推动亚洲供应商准入。',
    tags: ['Tier1', '内饰系统', '北美'],
    contacts: [
      { name: 'Karen Doyle', title: '高级采购', channel: 'email', value: 'k.doyle@meridian-int.com', verified: true },
      { name: 'Robert Chen', title: '供应商质量工程师', channel: 'linkedin', value: 'linkedin.com/in/rchen-sqe', verified: true },
    ],
    signals: [
      { date: '2025-01', text: '发布安全带组件 RFQ（年量 240 万件）' },
      { date: '2024-11', text: '海关记录：自亚洲进口冲压件 6 票' },
      { date: '2024-09', text: '供应商日：明确中国直采比例提升至 25%' },
      { date: '2024-07', text: '获得北美主机厂新平台定点' },
    ],
    valuePoint: '零缺陷交付 + IATF16949 直供资质',
    channelAdvice: 'Email 首选 · 英语',
  },
  aurora: {
    employees: '640 人',
    reasons: ['终端品牌方，家居五金精冲件需求', '供应链总监近期关注中国供应商', '海关记录：自中国进口金属构件 5 票'],
    entryPoint: '建议以『精冲件表面光洁度免后处理』切入供应链总监',
    europeGrid: null,
    website: 'auroracasa.com.br',
    city: '巴西 · 圣保罗',
    revenue: 'R$320M',
    intro: '巴西中高端家居品牌，功能五金件年采购量增长 31%，正在建立中国直采渠道以替代本地高价供应。',
    tags: ['终端品牌方', '家居五金', '拉美'],
    contacts: [
      { name: 'Marina Costa', title: '供应链总监', channel: 'email', value: 'marina.costa@auroracasa.com.br', verified: true },
      { name: 'Paulo Mendes', title: '采购分析师', channel: 'linkedin', value: 'linkedin.com/in/pmendes-sc', verified: false },
    ],
    signals: [
      { date: '2024-12', text: '海关记录：自中国进口金属构件 5 票' },
      { date: '2024-10', text: '发布功能五金件年度招标' },
      { date: '2024-08', text: '供应链总监 LinkedIn 关注 3 家中国冲压企业' },
      { date: '2024-06', text: '新开 2 家旗舰店，五金件需求放量' },
    ],
    valuePoint: '表面光洁度免后处理 + 综合成本降低 22%',
    channelAdvice: 'Email 首选 · 葡语/英语',
  },
  norteno: {
    employees: '180 人',
    reasons: ['墨西哥经销商，覆盖北美售后渠道', '有中国采购记录（海关 2024）', '总经理直连，决策链短'],
    entryPoint: '建议以『成本降低 22% 的中国方案』切入总经理',
    europeGrid: null,
    website: 'gruponorteno.mx',
    city: '墨西哥 · 蒙特雷',
    revenue: '$24M',
    intro: '蒙特雷汽配经销商，服务北美售后与本地主机厂二级配套，近年扩大中国直采比例。',
    tags: ['经销商', '售后市场', '墨西哥'],
    contacts: [
      { name: 'Diego Fernández', title: '总经理', channel: 'email', value: 'diego@gruponorteno.mx', verified: false },
      { name: 'Lucía Ramírez', title: '采购主管', channel: 'linkedin', value: 'linkedin.com/in/lramirez-gn', verified: true },
    ],
    signals: [
      { date: '2024-12', text: '海关记录：自中国进口冲压件 4 票' },
      { date: '2024-10', text: '参加上海法兰克福汽配展' },
      { date: '2024-08', text: '官网新增「中国直采」品类页' },
      { date: '2024-05', text: '蒙特雷新仓投入使用' },
    ],
    valuePoint: '成本降低 22% + 稳定交期',
    channelAdvice: 'WhatsApp 首选 · 西语',
  },
  polauto: {
    employees: '95 人',
    reasons: ['波兰汽配分销网络覆盖中东欧', '官网列有精冲件品类', 'LinkedIn 显示新设采购岗'],
    entryPoint: '建议以『IATF16949 直供资质 + 稳定交期』切入采购经理',
    europeGrid: [50, 8],
    website: 'polauto.pl',
    city: '波兰 · 波兹南',
    revenue: '€18M',
    intro: '波兹南汽配分销商，覆盖波兰、捷克、斯洛伐克售后网络，SKU 超 12,000，积极引入中国直供品牌。',
    tags: ['经销商', '中东欧', '售后'],
    contacts: [
      { name: 'Anna Kowalska', title: '采购经理', channel: 'email', value: 'a.kowalska@polauto.pl', verified: false },
      { name: 'Tomasz Nowak', title: '品类经理', channel: 'linkedin', value: 'linkedin.com/in/tnowak-pa', verified: true },
    ],
    signals: [
      { date: '2025-01', text: 'LinkedIn 发布采购岗招聘（冲压件品类）' },
      { date: '2024-11', text: '官网新增精冲件品类页' },
      { date: '2024-09', text: '参加法兰克福汽配展中国馆' },
      { date: '2024-06', text: '捷克分仓扩容 40%' },
    ],
    valuePoint: 'IATF16949 直供资质 + 全型号覆盖',
    channelAdvice: 'Email 首选 · 波兰语/英语',
  },
  gulf: {
    employees: '60 人',
    reasons: ['海湾市场汽配贸易枢纽', '转口贸易覆盖 GCC 六国', '创始人近期考察中国供应链'],
    entryPoint: '建议以『中国直供 + 迪拜仓前置』切入创始人',
    europeGrid: null,
    website: 'gulfcrescent.ae',
    city: '阿联酋 · 迪拜',
    revenue: '$15M',
    intro: '迪拜汽配贸易商，杰贝阿里自贸区设仓，转口覆盖沙特、阿曼、卡塔尔等海湾市场。',
    tags: ['贸易商', '海湾市场', '转口'],
    contacts: [
      { name: 'Omar Al-Rashid', title: '创始人', channel: 'email', value: 'omar@gulfcrescent.ae', verified: false },
      { name: 'Fatima Hassan', title: '运营经理', channel: 'linkedin', value: 'linkedin.com/in/fhassan-gc', verified: false },
    ],
    signals: [
      { date: '2024-12', text: '创始人到访广交会汽配馆' },
      { date: '2024-10', text: '海关记录：自中国进口汽配 3 票' },
      { date: '2024-08', text: '杰贝阿里新仓签约' },
      { date: '2024-05', text: '官网开通中文询价入口' },
    ],
    valuePoint: '中国直供 + 稳定交期 21 天',
    channelAdvice: 'WhatsApp 首选 · 英语/阿语',
  },
  mekong: {
    employees: '350 人',
    reasons: ['越南本土制造商，模具外协需求', '冲压产线扩建，设备到位', '工程主管有中国供应商合作经历'],
    entryPoint: '建议以『模具寿命数据 + 联合评审』切入工程主管',
    europeGrid: null,
    website: 'mekongprecision.vn',
    city: '越南 · 胡志明市',
    revenue: '$21M',
    intro: '胡志明市精密冲压制造商，服务日系车企二级配套，模具自制率不足 40%，外协需求明确。',
    tags: ['制造商', '模具外协', '越南'],
    contacts: [
      { name: 'Nguyen Van Thanh', title: '工程主管', channel: 'email', value: 'thanh.nguyen@mekongprecision.vn', verified: false },
      { name: 'Tran Thi Mai', title: '采购专员', channel: 'linkedin', value: 'linkedin.com/in/ttmai-mp', verified: true },
    ],
    signals: [
      { date: '2024-12', text: '冲压产线二期设备到位' },
      { date: '2024-10', text: '海关记录：自中国进口模具 2 票' },
      { date: '2024-08', text: '招聘「模具设计工程师」' },
      { date: '2024-06', text: '获得日系车企二级供应商资质' },
    ],
    valuePoint: '模具寿命 1,200 万次 + 48h 快速打样',
    channelAdvice: 'Email 首选 · 英语/越南语',
  },
}

/** 快捷模板（search.md Section 1，点击填入输入框） */
export const QUERY_TEMPLATES = [
  '墨西哥汽配经销商，有中国采购记录',
  '美国 Tier1 内饰采购总监',
  '阿联酋汽配贸易商，覆盖海湾市场',
  '越南本土制造商，模具外协需求',
] as const

/** 默认预填查询（search.md Section 1） */
export const DEFAULT_QUERY = '帮我找德国和波兰的座椅系统制造商，目标是采购负责人，年采购规模 500 万欧元以上'
