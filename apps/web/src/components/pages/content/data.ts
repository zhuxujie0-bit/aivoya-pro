/**
 * 内容资产页面数据（content.md §2 示例 12 张，口径与 design.md §10 一致）。
 */
import type { ChannelKey } from '@/data/mock'
import type { EvidenceItem } from '@/components/shared'

export type AssetType = 'copy' | 'image' | 'poster' | 'video' | 'dh' | 'document'

export const TYPE_LABEL: Record<AssetType, string> = {
  copy: '文案',
  image: '图片',
  poster: '海报',
  video: '视频',
  dh: '数字人',
  document: '手册',
}

/** Tabs 计数（design.md §10：342 = 156 + 128 + 34 + 16 + 8） */
export const TYPE_COUNT: Record<AssetType | 'all', number> = {
  all: 342,
  copy: 156,
  image: 128,
  poster: 34,
  video: 16,
  dh: 8,
  document: 0,
}

export interface ContentAsset {
  id: string
  type: AssetType
  title: string
  channel: ChannelKey | 'general'
  market: string
  language: string
  productId?: string
  /** 自定义文件夹 id（小类归档，用户自建）；独立于 productId 的产品归档（大类）。 */
  folderId?: string
  /** 封面图（海报 4:5 / 视频 16:9 / 数字人与图片 1:1）；空则按类型渲染占位 */
  cover?: string
  /** 纯 CSS 渐变占位封面（pine-800→pine-600） */
  gradientCover?: boolean
  /** 文案卡正文预览（3 行） */
  previewLines?: readonly string[]
  usage: number
  /** 底部性能行（mono caption） */
  perf: string
  /** 排序字段 */
  replyRate?: number
  adoption: number
  updated: string
  /** 视频时长（mono 角标） */
  duration?: string
  /** 顶部琥珀小徽章（如「表现优异」） */
  topBadge?: string
  evidence: readonly EvidenceItem[]
  created: string
  assetKind?: 'COPY' | 'IMAGE' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN' | 'DOCUMENT'
  assetStatus?: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ARCHIVED'
  assetVersion?: number
  mimeType?: string | null
  archiveRestoreKnown?: boolean
}

const EV = {
  handbook: {
    file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12',
    summary: '精冲齿板采用 DC04 钢，齿形精度 IT7 级，冲裁断面光洁度 Ra0.8μm，适配座椅调角器核心工况。',
    confidence: 96, time: '2025-01-12 14:20',
  },
  handbook2: {
    file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18',
    summary: '精冲件免二次加工，装配效率提升 32%，尺寸公差 ±0.01mm，批量一致性 CPK≥1.67。',
    confidence: 95, time: '2025-01-12 14:21',
  },
  iatf: {
    file: '《IATF16949 证书扫描件.pdf》', type: 'pdf',
    summary: 'IATF16949 质量管理体系认证，覆盖精密冲压件与精冲模具的设计、制造全流程。',
    confidence: 94, time: '2025-01-12 14:22',
  },
  capacity: {
    file: '《2024 产能与交付白皮书.pdf》', type: 'pdf', locator: 'P.6',
    summary: '2024 年精冲件产能 2,400 万件，对欧交付周期 21 天，紧急订单 14 天绿色通道。',
    confidence: 93, time: '2025-01-13 09:10',
  },
  material: {
    file: '《材料检测报告-DC04 钢.pdf》', type: 'pdf',
    summary: 'DC04 钢屈服强度 140-210MPa，延伸率 ≥38%，批次检测合格率 100%。',
    confidence: 92, time: '2025-01-13 09:12',
  },
  video: {
    file: '企业官网介绍视频', type: 'video', locator: '00:42 帧',
    summary: '冲压车间 800T 精冲机群与三次元机械臂联线，年产 2,400 万件自动化产线实景。',
    confidence: 90, time: '2025-01-13 10:05',
  },
  customs: {
    file: '海关出口记录 2023-2024', type: 'record',
    summary: '2023-2024 年对德国出口精冲件 48 批次，平均交付周期 21 天，零批次质量索赔。',
    confidence: 91, time: '2025-01-13 10:06',
  },
} satisfies Record<string, EvidenceItem>

export const ASSETS: readonly ContentAsset[] = [
  {
    id: 'copy-de-email-a',
    type: 'copy',
    title: '德国·采购负责人·首轮 Email 模板 A',
    channel: 'email',
    market: '德国',
    language: '德语',
    productId: 'gear',
    usage: 48,
    perf: '使用 48 次 · 回复率 16.2%',
    replyRate: 16.2,
    adoption: 86,
    updated: '2025-01-13',
    previewLines: [
      'Sehr geehrter Herr Wagner,',
      'als IATF16949-zertifizierter Hersteller beliefern wir {公司名} mit montagefertigen {产品线}…',
      '…reduzieren die Montagezeit um bis zu 32 %. Gerne sende ich Ihnen ein kostenloses Musterset.',
    ],
    evidence: [EV.handbook, EV.iatf, EV.customs],
    created: '2025-01-06 10:24',
  },
  {
    id: 'copy-li-engineer',
    type: 'copy',
    title: 'LinkedIn 开场白·工程师版',
    channel: 'linkedin',
    market: '美国',
    language: '英语',
    productId: 'gear',
    usage: 32,
    perf: '使用 32 次 · 回复率 21.4%',
    replyRate: 21.4,
    adoption: 91,
    updated: '2025-01-14',
    topBadge: '表现优异',
    previewLines: [
      'Hi Karen, saw Meridian is expanding seat production…',
      'We manufacture IATF16949-certified fineblanking parts (±0.01mm) for recliners…',
      'Worth a 15-min exchange this week?',
    ],
    evidence: [EV.handbook2, EV.iatf],
    created: '2025-01-08 16:40',
  },
  {
    id: 'poster-de-hannover',
    type: 'poster',
    title: '汉诺威工业展·展位海报',
    channel: 'landing',
    market: '德国',
    language: '德语',
    productId: 'gear',
    cover: './content-poster-de.png',
    usage: 3,
    perf: '使用 3 次 · 展会扫码 214 次',
    adoption: 78,
    updated: '2025-01-10',
    evidence: [EV.handbook, EV.video],
    created: '2025-01-05 09:12',
  },
  {
    id: 'poster-uae-brand',
    type: 'poster',
    title: '中东汽配展·品牌海报',
    channel: 'landing',
    market: '阿联酋',
    language: '英语/阿语',
    productId: 'buckle',
    cover: './content-poster-uae.png',
    usage: 2,
    perf: '使用 2 次 · 展会扫码 96 次',
    adoption: 74,
    updated: '2025-01-09',
    evidence: [EV.iatf, EV.capacity],
    created: '2025-01-04 15:30',
  },
  {
    id: 'video-factory-tour',
    type: 'video',
    title: '工厂巡礼·90 秒英文版',
    channel: 'linkedin',
    market: '全球',
    language: '英语',
    productId: 'gear',
    cover: './content-video-cover.png',
    usage: 18,
    perf: '使用 18 次 · 平均完播 64%',
    replyRate: 12.6,
    adoption: 82,
    updated: '2025-01-12',
    duration: '01:32',
    evidence: [EV.video, EV.capacity, EV.iatf],
    created: '2025-01-03 11:08',
  },
  {
    id: 'dh-de-product',
    type: 'dh',
    title: '数字人·产品讲解（德语）',
    channel: 'whatsapp',
    market: '德国',
    language: '德语',
    productId: 'gear',
    cover: './avatar-dh-1.png',
    usage: 6,
    perf: '使用 6 次 · 平均观看 48 秒',
    adoption: 80,
    updated: '2025-01-11',
    evidence: [EV.handbook, EV.handbook2],
    created: '2025-01-07 14:52',
  },
  {
    id: 'dh-en-invite',
    type: 'dh',
    title: '数字人·展会邀约（英语）',
    channel: 'email',
    market: '美国',
    language: '英语',
    productId: 'busbar',
    cover: './avatar-dh-2.png',
    usage: 4,
    perf: '使用 4 次 · 打开率 61.3%',
    replyRate: 18.9,
    adoption: 76,
    updated: '2025-01-10',
    evidence: [EV.capacity, EV.video],
    created: '2025-01-06 17:21',
  },
  {
    id: 'image-gear-set',
    type: 'image',
    title: '精冲齿板·场景精修图组 ×6',
    channel: 'email',
    market: '通用',
    language: '通用',
    productId: 'gear',
    cover: './product-gear.png',
    usage: 56,
    perf: '使用 56 次 · 被 5 个活动引用',
    adoption: 95,
    updated: '2025-01-14',
    evidence: [EV.material, EV.handbook],
    created: '2025-01-02 10:15',
  },
  {
    id: 'copy-wa-es',
    type: 'copy',
    title: 'WhatsApp 西语开场白 ×6',
    channel: 'whatsapp',
    market: '墨西哥',
    language: '西语',
    productId: 'buckle',
    usage: 24,
    perf: '使用 24 次 · 回复率 24.8%',
    replyRate: 24.8,
    adoption: 88,
    updated: '2025-01-13',
    previewLines: [
      'Hola Diego, soy Zhang Rui de Ningbo Jingcheng (IATF16949)…',
      'Fabricamos componentes de estampado fino para cinturones de seguridad…',
      '¿Le parece una llamada breve esta semana?',
    ],
    evidence: [EV.iatf, EV.customs],
    created: '2025-01-09 09:47',
  },
  {
    id: 'copy-lp-busbar',
    type: 'copy',
    title: 'Landing Page·新能源连接排专题',
    channel: 'landing',
    market: '全球',
    language: '英语',
    productId: 'busbar',
    usage: 7,
    perf: 'PV 2,140 · 留资 36',
    replyRate: 9.4,
    adoption: 84,
    updated: '2025-01-12',
    previewLines: [
      'Fineblanked Copper-Aluminum Busbar for EV Battery Packs',
      '±0.01mm tolerance · IATF16949 · 21-day delivery to EU/US…',
      'Download spec sheet & request free samples →',
    ],
    evidence: [EV.capacity, EV.material, EV.customs],
    created: '2025-01-05 13:36',
  },
  {
    id: 'poster-vn-invite',
    type: 'poster',
    title: '越南制造展·邀请函海报',
    channel: 'landing',
    market: '越南',
    language: '越南语',
    productId: 'mold',
    gradientCover: true,
    usage: 1,
    perf: '使用 1 次 · 新近生成',
    adoption: 70,
    updated: '2025-01-14',
    evidence: [EV.iatf, EV.handbook2],
    created: '2025-01-14 08:58',
  },
  {
    id: 'copy-followup-3',
    type: 'copy',
    title: 'Follow-up 邮件·第 3 封模板',
    channel: 'email',
    market: '通用',
    language: '英语',
    productId: 'gear',
    usage: 61,
    perf: '使用 61 次 · 打开率 58.2%',
    replyRate: 14.7,
    adoption: 92,
    updated: '2025-01-14',
    previewLines: [
      'Hi {FirstName}, one last note from my side…',
      'Our fineblanking parts cut assembly time by 32% at a leading seat maker…',
      'If timing is off, I will check back next quarter. Best, Zhang Rui',
    ],
    evidence: [EV.handbook2, EV.customs],
    created: '2025-01-04 10:02',
  },
]

/* ============================== 筛选项 ============================== */

export const MARKET_OPTIONS = ['德国', '美国', '墨西哥', '波兰', '阿联酋', '越南', '巴西', '全球', '通用'] as const
export const LANGUAGE_OPTIONS = ['中文', '英语', '德语', '西语', '葡语', '阿语', '越南语', '通用'] as const

export type SortKey = 'reply' | 'adoption' | 'updated'

export const SORT_OPTIONS: readonly { key: SortKey; label: string }[] = [
  { key: 'reply', label: '按回复率' },
  { key: 'adoption', label: '按采用率' },
  { key: 'updated', label: '最近更新' },
]

/** 数字人专区（content.md §3） */
export const DIGITAL_HUMANS = [
  {
    id: 'dh-1',
    name: '小航 · 东亚商务形象',
    avatar: './avatar-dh-1.png',
    status: '训练完成',
    languages: ['中', '英', '德', '西', '葡', '阿'],
    script: '您好，我是宁波精成的数字业务代表小航。我们的精冲齿板已配套三家德国座椅系统制造商……',
  },
  {
    id: 'dh-2',
    name: 'Marco · 欧洲商务形象',
    avatar: './avatar-dh-2.png',
    status: '训练完成',
    languages: ['中', '英', '德', '西', '葡', '阿'],
    script: 'Hello, I\'m Marco from Ningbo Jingcheng. Let me walk you through our IATF16949-certified fineblanking line……',
  },
] as const

/** 资产预览 Drawer：近 30 天使用 mini 柱图（10 根） */
export const USAGE_BARS = [3, 5, 4, 7, 6, 9, 8, 11, 9, 12] as const
