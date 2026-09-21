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
  /** 展示用的生成时间，精确到分钟（`2026-09-21 09:27`）。 */
  created: string
  /**
   * 排序用的生成时间，完整 ISO 时间戳，**不要截断**。
   *
   * 列表排序一直用的是 `updated`，而两个 mapper 都把它 `.slice(0, 10)` 成了纯日期——于是
   * 同一天生成的资产排序键完全相同，localeCompare 恒返回 0，排序退化成任意顺序。
   * 用户看到的就是"既不按生成先后、也不按名称或文件夹"的乱序（实测 18 份资产里绝大多数
   * 是同一天生成的，所以几乎整屏都是乱的）。`created` 精确到分钟也不够——同一批生成的
   * 资产往往落在同一分钟内。所以单列一个完整时间戳字段专供排序。
   */
  createdAtIso: string
  assetKind?: 'COPY' | 'IMAGE' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN' | 'DOCUMENT'
  assetStatus?: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ARCHIVED'
  assetVersion?: number
  mimeType?: string | null
  archiveRestoreKnown?: boolean
}

/* ============================== 筛选项 ============================== */

export const MARKET_OPTIONS = ['德国', '美国', '墨西哥', '波兰', '阿联酋', '越南', '巴西', '全球', '通用'] as const
export const LANGUAGE_OPTIONS = ['中文', '英语', '德语', '西语', '葡语', '阿语', '越南语', '通用'] as const

export type SortKey = 'reply' | 'adoption' | 'updated' | 'created'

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
