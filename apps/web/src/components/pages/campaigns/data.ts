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

export const EMAIL_VERSIONS: readonly ContentVersion[] = [
  {
    id: 'a',
    label: '版本 A',
    subject: 'Ihre Feinschneidteile – montagefertig ohne Nachbearbeitung',
    openRate: '57.2%',
    leading: true,
    note: '当前领先 · 打开率 57.2%',
    tone: '德语 · 正式商务语气',
    body: [
      ['Sehr geehrter Herr Wagner,'],
      [
        'als IATF16949-zertifizierter Hersteller beliefern wir ',
        { v: '公司名' },
        ' mit montagefertigen ',
        { v: '产品线' },
        ' für Sitzversteller – ohne Nachbearbeitung, bei einer Maßgenauigkeit von ±0,01 mm.',
      ],
      ['Unsere DC04-Feinschneidteile reduzieren die Montagezeit um bis zu 32 % und senken die Ausschussrate nachweislich (Referenz: führender Sitzsystemhersteller, 2024).'],
      ['Gerne sende ich Ihnen ein kostenloses Musterset für Ihre laufende Q1-Ausschreibung. Mit freundlichen Grüßen, Zhang Rui · Ningbo Jingcheng'],
    ],
  },
  {
    id: 'b',
    label: '版本 B',
    subject: 'Zeitersparnis in Ihrer Sitzproduktion',
    openRate: '52.8%',
    note: '打开率 52.8%',
    tone: '德语 · 正式商务语气',
    body: [
      ['Sehr geehrter Herr Wagner,'],
      [
        'wie viel Zeit verliert Ihr Team aktuell mit der Nachbearbeitung von Stanzteilen? Unsere ',
        { v: '产品线' },
        ' kommen montagefertig bei ',
        { v: '公司名' },
        ' an – geprüft nach IATF16949.',
      ],
      ['Ein aktueller Kunde spart so 32 % Montagezeit pro Sitzversteller-Einheit.'],
      ['Darf ich Ihnen ein Musterset und unsere Referenzliste zusenden? Mit freundlichen Grüßen, Zhang Rui'],
    ],
  },
]

export const LINKEDIN_VERSIONS: readonly ContentVersion[] = [
  {
    id: 'a',
    label: '版本 A',
    openRate: '通过率 41%',
    leading: true,
    note: '邀请备注 · 当前领先',
    tone: '德语 · 专业亲和',
    body: [
      [
        'Herr Wagner, ich habe gesehen, dass ',
        { v: '公司名' },
        ' die Sitzproduktion erweitert. Wir fertigen IATF16949-zertifizierte Feinschneidteile (±0,01 mm) für Sitzversteller – gerne kurz austauschen?',
      ],
      [
        '通过后首条消息：Danke für die Vernetzung! Hier ein 2-seitiges Profil unserer ',
        { v: '产品线' },
        ' inkl. Referenzen aus der deutschen Sitzindustrie. Passt ein 15-minütiger Austausch diese Woche?',
      ],
    ],
  },
  {
    id: 'b',
    label: '版本 B',
    openRate: '通过率 36%',
    note: '邀请备注',
    tone: '德语 · 同行案例切入',
    body: [
      [
        'Herr Wagner, ein Sitzsystemhersteller aus Bayern spart mit unseren Feinschneidteilen 32 % Montagezeit. Ich dachte, das könnte für ',
        { v: '公司名' },
        ' relevant sein – connect?',
      ],
      [
        '通过后首条消息：Danke! Anbei die Kurzreferenz (2 Seiten) zu unseren ',
        { v: '产品线' },
        '. Bei Interesse sende ich gerne Muster nach Bayern.',
      ],
    ],
  },
]

export const WHATSAPP_VERSIONS: readonly ContentVersion[] = [
  {
    id: 'a',
    label: '版本 A',
    openRate: '回复率 24.8%',
    leading: true,
    note: '图文开场 · 当前领先',
    tone: '德语 · 简洁直接',
    body: [
      [
        'Guten Tag Herr Wagner, hier ist Zhang Rui von Ningbo Jingcheng (IATF16949). Anbei ein Foto unserer ',
        { v: '产品线' },
        ' – montagefertig, ±0,01 mm. Passt ein kurzer Call diese Woche?',
      ],
    ],
  },
  {
    id: 'b',
    label: '版本 B',
    openRate: '回复率 21.3%',
    note: '纯文本开场',
    tone: '德语 · 简洁直接',
    body: [
      [
        'Guten Tag Herr Wagner, kurze Frage: Sucht ',
        { v: '公司名' },
        ' aktuell Feinschneidteile für Sitzversteller? Wir liefern IATF16949-geprüft nach Deutschland (21 Tage).',
      ],
    ],
  },
]

/* ---------- 发送节奏（B3） ---------- */
/* ---------- 受众摘要 + 发送日志（B4） ---------- */

export const AUDIENCE_COUNTRIES = [
  { iso: 'DE', label: '德国', value: 380 },
  { iso: 'PL', label: '波兰', value: 120 },
] as const

export const AUDIENCE_ROLES = [
  { label: '采购负责人', pct: 62 },
  { label: '工程师', pct: 24 },
  { label: '企业高管', pct: 14 },
] as const

export type LogTone = 'success' | 'info' | 'danger' | 'amber'

export interface SendLogRow {
  time: string
  text: string
  tone: LogTone
  /** 统一回复跳转链接文案 */
  link?: string
}

export const SEND_LOG: readonly SendLogRow[] = [
  { time: '01-14 09:02', text: '已送达 stefan.wagner@bayern-sitz.de · Email 首轮', tone: 'success' },
  { time: '01-14 09:05', text: '已打开 stefan.wagner@bayern-sitz.de（移动端）', tone: 'info' },
  { time: '01-14 09:41', text: '收到回复 Stefan Wagner：请求报价与交期', tone: 'amber', link: '已同步至统一回复' },
  { time: '01-14 09:12', text: '已送达 anna.kowalska@polauto.pl · Email 首轮', tone: 'success' },
  { time: '01-14 09:30', text: 'LinkedIn 连接请求已通过 · Jonas Weber', tone: 'success' },
  { time: '01-14 10:05', text: 'WhatsApp 消息已读 · Omar Al-Rashid', tone: 'info' },
  { time: '01-14 10:22', text: '退信：域名不存在 info@auto-sitze24.de → 已从受众移除并标记', tone: 'danger' },
  { time: '01-14 10:40', text: '已送达 k.doyle@meridian-int.com · 第 2 封随访', tone: 'success' },
  { time: '01-14 11:03', text: '已打开 marina.costa@auroracasa.com.br（桌面端）', tone: 'info' },
  { time: '01-14 11:26', text: '询盘标记：Bayern Sitzsysteme 请求正式报价单', tone: 'amber', link: '查看询盘' },
]
