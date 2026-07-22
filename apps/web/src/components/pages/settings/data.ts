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

export const MEMBERS: readonly Member[] = [
  { name: '张睿', email: 'zhangrui@jingcheng-auto.com', role: '管理员', scope: '全部权限', lastActive: '当前在线', online: true, avatarBg: '#F7DCB3', avatarFg: '#B96A14' },
  { name: '陈曦', email: 'chenxi@jingcheng-auto.com', role: '销售', scope: '客户 / 活动 / 会话', lastActive: '5 分钟前', avatarBg: '#DCEAE2', avatarFg: '#265947' },
  { name: '李牧', email: 'limu@jingcheng-auto.com', role: '销售', scope: '客户 / 会话', lastActive: '2 小时前', avatarBg: '#DCEAE2', avatarFg: '#265947' },
  { name: '王珂', email: 'wangke@jingcheng-auto.com', role: '审核员', scope: '内容审核 / 授权', lastActive: '昨天', avatarBg: '#F9E7E2', avatarFg: '#BE4A38' },
  { name: 'Sofia Zhang', email: 'sofia@jingcheng-auto.com', role: '销售', scope: '客户 / 会话 · 海外代表', lastActive: '3 天前', avatarBg: '#E3F0ED', avatarFg: '#3E7C6F' },
] as const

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
    id: 'apollo', name: 'Apollo.io', icon: Database, iconBg: '#FBF0DC', iconFg: '#B96A14',
    connected: true, purpose: '联系人数据补全',
    details: ['API Key ••••••3f9a', '本月调用 4,218 次'],
  },
  {
    id: 'google', name: 'Google Search / Maps', icon: Globe2, iconBg: '#E3F0ED', iconFg: '#3E7C6F',
    connected: true, purpose: '客户发现源（区域扫描）',
    details: ['本月调用 12,040 次', '覆盖 7 个目标市场'],
  },
  {
    id: 'linkedin', name: 'LinkedIn（销售导航器）', icon: Linkedin, iconBg: '#E3EDF5', iconFg: '#2B6C9C',
    connected: true, purpose: '触达与资料获取',
    details: ['账号 Zhang Rui（宁波精成）', '每日互动上限 40，由 飞书 Agent 自动控制'],
  },
  {
    id: 'whatsapp', name: 'WhatsApp Business API', icon: MessageCircle, iconBg: '#E4F2EA', iconFg: '#3D9A63',
    connected: true, purpose: '商务账号已认证 ✓',
    details: ['模板消息 6 个已批准', '本月发送 216 条'],
  },
  {
    id: 'customs', name: '海关数据（反向核验）', icon: Landmark, iconBg: '#F0F6F2', iconFg: '#265947',
    connected: true, purpose: '覆盖 38 国进口记录',
    details: ['最近同步 2025-01-12', '支撑三级可信验证'],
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

export const AUDIT_LOG: readonly AuditRow[] = [
  { time: '01-14 10:20', operator: '张睿', action: '授权外发', object: '德国活动第 2 批（32 封）', result: '成功' },
  { time: '01-14 09:48', operator: '王珂', action: '驳回内容', object: 'WhatsApp 西语模板 #3（理由：价格表述）', result: '已记录' },
  { time: '01-13 17:02', operator: '陈曦', action: '导出线索', object: '德国 412 条 CSV', result: '成功' },
  { time: '01-13 15:26', operator: '系统（守衡）', action: '自动拦截', object: '夸大表述内容 ×2', result: '已回滚' },
  { time: '01-13 11:40', operator: '张睿', action: '修改设置', object: '开启「新市场首次触达需合规复核」', result: '成功' },
  { time: '01-12 18:05', operator: 'Sofia Zhang', action: '更新签名', object: 'Email 签名模板 v4', result: '成功' },
  { time: '01-12 09:31', operator: '系统（飞书）', action: '暂停发送', object: 'LinkedIn 互动达日上限 40', result: '已记录' },
  { time: '01-11 16:47', operator: '李牧', action: '编辑后授权', object: '墨西哥 WhatsApp 开场白 ×24', result: '成功' },
] as const

/* ============================== 用量与账单 ============================== */

export interface UsageBar {
  label: string
  used: number
  total: number
  unit: string
  /** 强制 amber（AI 任务条，settings.md §Section 5） */
  amber?: boolean
}

export const USAGE_BARS: readonly UsageBar[] = [
  { label: 'AI 任务额度', used: 18420, total: 30000, unit: '次', amber: true },
  { label: '客户搜索 credits', used: 1758, total: 3000, unit: '次' },
  { label: '验证额度', used: 2214, total: 5000, unit: '次' },
  { label: '内容生成', used: 96, total: 200, unit: '份' },
] as const
