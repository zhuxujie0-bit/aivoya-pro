/**
 * 多渠道触达页面数据（campaigns.md §A2 / §B，口径与 design.md §10 一致）。
 */
import type { ChannelKey } from '@/data/mock'

/* ============================== 活动列表（视图 A） ============================== */

export type CampaignCardStatus = 'active' | 'review' | 'done' | 'paused'

export interface RhythmStep {
  /** 节点日，如 D0 */
  day: string
  /** 距上节点等待天数（首节点为 0） */
  waitDays: number
  channel: ChannelKey
  label: string
  /** 已完成（实心），否则待执行 */
  done: boolean
  stat?: string
}

export interface CampaignMetrics {
  open?: string
  reply?: string
  inquiry?: number
  bounce?: string
}

export interface CampaignItem {
  id: string
  name: string
  status: CampaignCardStatus
  statusLabel: string
  meta: string
  /** 已启用渠道（三图标组中其余灰显） */
  channels: readonly ChannelKey[]
  reached: number
  total: number
  metrics: CampaignMetrics
  rhythm: readonly RhythmStep[]
  /** 已完成活动的 ROI 徽章 */
  roi?: string
  /** 待审核条数 */
  reviewCount?: number
}
/* ============================== 活动详情（视图 B） ============================== */

/** 30 天效果趋势（隔 2 天采样，累计口径：触达 342 / 打开 192 ≈ 56.1% / 回复 61 ≈ 17.8%） */
export const TREND_30D = [
  { d: '12-16', reached: 24, opened: 9, replied: 1 },
  { d: '12-18', reached: 52, opened: 23, replied: 3 },
  { d: '12-20', reached: 84, opened: 41, replied: 7 },
  { d: '12-22', reached: 112, opened: 57, replied: 11 },
  { d: '12-24', reached: 138, opened: 72, replied: 15 },
  { d: '12-26', reached: 166, opened: 88, replied: 19 },
  { d: '12-28', reached: 191, opened: 103, replied: 24 },
  { d: '12-30', reached: 214, opened: 117, replied: 29 },
  { d: '01-01', reached: 236, opened: 130, replied: 34 },
  { d: '01-03', reached: 258, opened: 143, replied: 39 },
  { d: '01-05', reached: 276, opened: 154, replied: 44 },
  { d: '01-07', reached: 294, opened: 165, replied: 49 },
  { d: '01-09', reached: 310, opened: 175, replied: 53 },
  { d: '01-11', reached: 326, opened: 184, replied: 57 },
  { d: '01-14', reached: 342, opened: 192, replied: 61 },
] as const

/* ---------- 渠道内容（B2） ---------- */

/** 正文内联片段：纯文本或个性化变量 token */
export type Inline = string | { v: string }
/** 一个正文段落 */
export type Paragraph = readonly Inline[]

export interface ContentVersion {
  id: string
  label: string
  subject?: string
  openRate?: string
  leading?: boolean
  note: string
  body: readonly Paragraph[]
  tone: string
}

/* ---------- 发送节奏（B3） ---------- */
/* ---------- 受众摘要 + 发送日志（B4） ---------- */

export type LogTone = 'success' | 'info' | 'danger' | 'amber'

export interface SendLogRow {
  time: string
  text: string
  tone: LogTone
  /** 统一回复跳转链接文案 */
  link?: string
}
