import { expect, it } from 'vitest'
import { translate } from '@/i18n/translate'
import type { LiveConversationDto } from '@/lib/email/inbox-client'
import type { CampaignDto } from '@/lib/campaigns/client'
import { buildNotifications, notificationTitle, formatNotificationRelativeTime, formatRelativeTime } from './build'

const en = (key: string, vars?: Record<string, string | number>) => translate('en', key, vars)
const zh = (key: string, vars?: Record<string, string | number>) => translate('zh', key, vars)

it('translates builder-owned titles and preserves exported titles and source variables', () => {
  const result = buildNotifications({
    conversations: [{ id: 'inquiry', customerName: '', unread: 1, intent: '询盘', lastMessageAt: '2026-09-09' } as LiveConversationDto],
    leads: [{ id: 'lead', createdAt: '2026-09-09', company: { name: '新客户', country: '德国' } }],
    campaigns: [{ id: 'campaign', name: '客户活动', status: 'running', metrics: { sent: 1 }, createdAt: '2026-09-09' } as CampaignDto],
  })
  const before = JSON.stringify(result)
  expect(result.items.map((item) => notificationTitle(item, zh))).toEqual(result.items.map((item) => item.title))
  expect(result.items.map((item) => notificationTitle(item, en))).toEqual([
    'New inquiry from New customer · Inquiry',
    'Added 新客户 (德国) to the customer library',
    'Development task “客户活动” sent 1 email',
  ])
  expect(notificationTitle({ ...result.items[0] }, en)).toBe(result.items[0].title)
  expect(JSON.stringify(result)).toBe(before)
  const supplied = buildNotifications({ conversations: [{ id: 'source', unread: 1, customerName: '新客户', intent: '询盘', lastMessageAt: '2026-09-09' } as LiveConversationDto], leads: [], campaigns: [] })
  expect(notificationTitle(supplied.items[0], en)).toBe('New inquiry from 新客户 · Inquiry')
})

it.each([
  ['询盘', 'Inquiry'], ['要资料', 'Requesting materials'], ['约会议', 'Meeting request'],
  ['砍价', 'Negotiation'], ['一般沟通', 'General conversation'], ['投诉', 'Complaint'],
  ['客户自定义', '客户自定义'], ['toString', 'toString'],
])('maps only known notification intent classifications: %s', (intent, expected) => {
  const { items } = buildNotifications({
    conversations: [{ id: 'source', unread: 1, customerName: '客户原名', intent, lastMessageAt: '2026-09-09' } as LiveConversationDto],
    leads: [], campaigns: [],
  })
  expect(notificationTitle(items[0], en)).toBe(`New inquiry from 客户原名 · ${expected}`)
  expect(notificationTitle(items[0], zh)).toBe(items[0].title)
  expect(notificationTitle({ ...items[0] }, en)).toBe(items[0].title)
})

it.each([
  [0, 'Just now'], [1, '1 minute ago'], [2, '2 minutes ago'],
  [60, '1 hour ago'], [120, '2 hours ago'], [1440, '1 day ago'], [2880, '2 days ago'],
] as const)('uses localized relative-time buckets at %s minutes without changing Chinese output', (minutes, english) => {
  const now = Date.parse('2026-09-09T12:00:00Z')
  const iso = new Date(now - minutes * 60000).toISOString()
  expect(formatNotificationRelativeTime(iso, en, 'en', now)).toBe(english)
  expect(formatNotificationRelativeTime(iso, zh, 'zh', now)).toBe(formatRelativeTime(iso, now))
})
