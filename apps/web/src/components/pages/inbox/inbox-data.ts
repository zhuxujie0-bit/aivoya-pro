/**
 * 统一回复页面私有的类型与文案元数据。
 * 会话和客户内容只由服务端会话接口提供。
 */
import type { ChannelKey, Customer } from '@/data/mock'
import type { EvidenceItem, TrioScores } from '@/components/shared'
import { originalText, type TranslationKey, type TranslationVars } from '@/i18n/types'

export type Intent = '询盘' | '要资料' | '约会议' | '砍价' | '一般沟通' | '投诉'

export const INTENT_META: Record<Intent, { chip: string }> = {
  '询盘': { chip: 'bg-amber-100 text-amber-600' },
  '要资料': { chip: 'bg-pine-100 text-pine-700' },
  '约会议': { chip: 'bg-info-bg text-info' },
  '砍价': { chip: 'bg-danger-bg text-danger' },
  '一般沟通': { chip: 'bg-sand-100 text-sand-600' },
  '投诉': { chip: 'bg-danger text-white' },
}

export const ALL_INTENTS: readonly Intent[] = ['询盘', '要资料', '约会议', '砍价', '一般沟通', '投诉']

export interface ChatMessage {
  id: string
  from: 'customer' | 'me' | 'system'
  time: string
  original?: string
  translated?: string
  translatedLanguage?: string
  text?: string
  attachment?: { name: string; size: string; mimeType?: string; url?: string }
  attachments?: Array<{ name: string; size: string; mimeType?: string; url?: string }>
  readAt?: string
  deliveryStatus?: string
}

export interface AiDraft {
  basedOn: string
  paragraphs: readonly string[]
  evidence: readonly EvidenceItem[]
}

export type InboxCustomer = Omit<Customer, 'scores'> & { scores: TrioScores }

export interface Conversation {
  conversationId: string
  leadId: string | null
  customerHandle: string
  displayName: string
  companyName: string | null
  customer?: InboxCustomer
  subject?: string
  externalThreadId?: string
  canReply?: boolean
  channel: ChannelKey
  intent: Intent
  unread: number
  starred?: boolean
  read?: boolean
  archived?: boolean
  time: string
  language: string
  preview: string
  city: string
  messages: readonly ChatMessage[]
  draft: AiDraft
  aiNote: string
  touchTimeline: readonly { date: string; text: string }[]
  intentProducts: readonly string[]
  dealProbability: number | null
  conversion?: {
    state: 'estimated' | 'calibrated' | 'insufficient_data'
    label: string
    reasons: readonly string[]
    asOf: string | null
    dataCompleteness: number | null
  }
}

export interface LocalizedInboxText {
  key: TranslationKey
  vars?: TranslationVars
}

export interface InboxPresentation {
  displayName?: LocalizedInboxText
  companyName?: LocalizedInboxText
  language?: LocalizedInboxText
  city?: LocalizedInboxText
  customerCompany?: LocalizedInboxText
  customerCountry?: LocalizedInboxText
  customerTitle?: LocalizedInboxText
  customerStage?: LocalizedInboxText
  draftBasedOn?: LocalizedInboxText
  draftEvidenceTimes?: ReadonlyArray<LocalizedInboxText | undefined>
  touchTimeline?: ReadonlyArray<LocalizedInboxText | undefined>
  conversionLabel?: LocalizedInboxText
}

const INBOX_PRESENTATIONS = new WeakMap<Conversation, InboxPresentation>()

export function setInboxPresentation(conversation: Conversation, presentation: InboxPresentation): Conversation {
  INBOX_PRESENTATIONS.set(conversation, presentation)
  return conversation
}

export function getInboxPresentation(conversation: Conversation): InboxPresentation | undefined {
  return INBOX_PRESENTATIONS.get(conversation)
}

export function copyInboxPresentation(
  source: Conversation,
  target: Conversation,
  patch: Partial<InboxPresentation> = {},
): Conversation {
  return setInboxPresentation(target, { ...getInboxPresentation(source), ...patch })
}

export function customerOf(conv: Conversation): InboxCustomer {
  if (!conv.customer) throw new Error(`conversation ${conv.conversationId} has no customer payload`)
  return conv.customer
}

/** 「关系」语气追加的收尾句（按客户语言） */
export const WARM_CLOSE: Record<string, string> = {
  [originalText('德语')]: 'Wir freuen uns auf die Zusammenarbeit mit Ihrem Team.',
  [originalText('葡萄牙语')]: 'Será um prazer trabalhar com você!',
  [originalText('英语')]: 'Looking forward to supporting your program.',
  [originalText('西班牙语')]: 'Queremos ser su socio de largo plazo en México.',
  [originalText('波兰语')]: 'Zapraszamy do współpracy!',
  [originalText('越南语')]: 'Chúc anh và gia đình một kỳ nghỉ Tết vui vẻ!',
}
