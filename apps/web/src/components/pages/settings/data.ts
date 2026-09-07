/**
 * 系统设置 —— 页面级 mock 数据（settings.md，口径遵循 design.md §10）。
 */
import type { LucideIcon } from 'lucide-react'
import {
  Building2, Database, Globe2, Landmark, Linkedin, Mail, MessageCircle, MessagesSquare,
} from 'lucide-react'

/* ============================== 团队与权限 ============================== */

export type MemberRole = '管理员' | '销售' | '审核员'

export interface Member {
  name: string
  email: string
  role: MemberRole
  scope: string
  lastActive: string
  online?: boolean
  /** 头像底/字色 */
  avatarBg: string
  avatarFg: string
}

/* ============================== API 集成 ============================== */

export interface Integration {
  id: string
  name: string
  icon: LucideIcon
  /** 品牌色浅底方块 */
  iconBg: string
  iconFg: string
  connected: boolean
  purpose: string
  details: string[]
  meta?: string
}

export const INTEGRATIONS: readonly Integration[] = [
  {
    id: 'apollo', name: '联系人数据连接', icon: Database, iconBg: '#FBF0DC', iconFg: '#B96A14',
    connected: false, purpose: '联系人数据补全',
    details: ['连接状态接口暂未接入'],
  },
  {
    id: 'google', name: '公开网页与地图连接', icon: Globe2, iconBg: '#E3F0ED', iconFg: '#3E7C6F',
    connected: false, purpose: '客户发现源（区域扫描）',
    details: ['连接状态接口暂未接入'],
  },
  {
    id: 'linkedin', name: 'LinkedIn 触达账号', icon: Linkedin, iconBg: '#E3EDF5', iconFg: '#2B6C9C',
    connected: false, purpose: '触达与资料获取',
    details: ['正在读取 LinkedIn 连接状态'],
  },
  {
    id: 'whatsapp', name: '即时通讯商务账号', icon: MessageCircle, iconBg: '#E4F2EA', iconFg: '#3D9A63',
    connected: false, purpose: '连接后可处理实时 WhatsApp 会话',
    details: ['扫码或配对码连接', '状态与账号配额实时同步'],
  },
  {
    id: 'customs', name: '海关数据（反向核验）', icon: Landmark, iconBg: '#F0F6F2', iconFg: '#265947',
    connected: false, purpose: '海关数据（反向核验）',
    details: ['连接状态接口暂未接入'],
  },
  {
    id: 'smtp', name: '企业邮箱（SMTP / IMAP）', icon: Mail, iconBg: '#F0F6F2', iconFg: '#12332A',
    connected: true, purpose: 'sales@jingcheng-auto.com',
    details: ['送达率 99.1%', '域名信誉：优'],
  },
  {
    id: 'hubspot', name: 'HubSpot CRM', icon: Building2, iconBg: '#F3F0E8', iconFg: '#6E6656',
    connected: false, purpose: '双向同步客户与活动',
    details: ['连接后自动映射线索阶段'],
  },
  {
    id: 'wecom', name: '企业微信', icon: MessagesSquare, iconBg: '#F3F0E8', iconFg: '#6E6656',
    connected: false, purpose: '内部通知机器人',
    details: ['审核提醒 / 发送战报推送'],
  },
] as const

/* ============================== 合规与安全 ============================== */

export interface ComplianceSwitch {
  id: string
  title: string
  description: string
  defaultOn: boolean
  locked?: boolean
  emphasize?: boolean
}

export const COMPLIANCE_SWITCHES: readonly ComplianceSwitch[] = [
  { id: 'manual-auth', title: '全部外发内容需人工授权', description: '关闭后 AI 将在授权模板范围内自动发送', defaultOn: true, emphasize: true },
  { id: 'new-market-review', title: '新市场首次触达需合规复核', description: '首次进入新国家 / 渠道时由守衡 Agent 复核', defaultOn: true },
  { id: 'sensitive-confirm', title: '敏感数据操作（导出 / 删除）需二次确认', description: '管理员强制开启，不可关闭', defaultOn: true, locked: true },
]

export const DATA_COMPLIANCE: readonly { text: string; date?: string }[] = [
  { text: 'GDPR 欧盟数据处理协议已签署', date: '2024-09-30' },
  { text: '个保法合规评估已完成', date: '2024-11' },
  { text: '数据出境授权备案已提交', date: '2025-01-08' },
]

export interface AuditRow {
  time: string
  operator: string
  action: string
  object: string
  result: '成功' | '已记录' | '已回滚'
}
