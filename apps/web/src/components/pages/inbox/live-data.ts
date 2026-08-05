import type { Customer, LeadStage } from '@/data/mock'
import type { LiveConversationDto } from '@/lib/email/inbox-client'
import type { ChatMessage, Conversation } from './inbox-data'

export function mapLiveConversation(dto: LiveConversationDto): Conversation {
  const customer = mapCustomer(dto)
  return {
    customerId: dto.id,
    customer,
    subject: dto.subject,
    customerHandle: dto.customerHandle,
    externalThreadId: dto.externalThreadId,
    channel: dto.channel === 'linkedin' ? 'linkedin' : dto.channel === 'whatsapp' ? 'whatsapp' : 'email',
    intent: dto.intent,
    unread: dto.unread,
    time: timeLabel(dto.lastMessageAt),
    language: dto.language || '未知',
    preview: dto.preview,
    city: dto.customer?.city || '未知',
    messages: dto.messages.map(mapMessage),
    draft: {
      basedOn: dto.draft?.evidence.length ? '已验证客户与产品证据' : '邮件上下文',
      paragraphs: dto.draft?.paragraphs ?? [],
      evidence: (dto.draft?.evidence ?? []).map((evidence) => ({
        file: evidence.providerId,
        type: 'record' as const,
        summary: evidence.claim,
        confidence: Math.round(evidence.confidence * 100),
        time: timeLabel(dto.lastMessageAt),
      })),
    },
    aiNote: dto.aiNote,
    touchTimeline: dto.messages.slice(-4).map((message) => ({
      date: shortDate(message.createdAt),
      text: message.direction === 'incoming' ? '收到 Email' : '发送 Email',
    })),
    intentProducts: [],
    dealProbability: Math.round(dto.confidence * 100),
  }
}

export function preserveSelectedConversation(
  currentId: string | null,
  conversations: readonly Conversation[],
): string | null {
  if (currentId && conversations.some((conversation) => conversation.customerId === currentId)) return currentId
  return conversations[0]?.customerId ?? null
}

function mapMessage(message: LiveConversationDto['messages'][number]): ChatMessage {
  const attachment = message.attachment
    ? { name: message.attachment.name, size: formatBytes(message.attachment.size) }
    : undefined
  return message.direction === 'incoming'
    ? {
        id: message.id,
        from: 'customer',
        time: timeLabel(message.createdAt),
        original: message.text,
        ...(attachment ? { attachment } : {}),
      }
    : {
        id: message.id,
        from: 'me',
        time: timeLabel(message.createdAt),
        text: message.text,
        ...(attachment ? { attachment } : {}),
      }
}

function mapCustomer(dto: LiveConversationDto): Customer {
  const live = dto.customer
  const scores = scoreRecord(live?.scores)
  return {
    id: dto.id,
    company: live?.company || dto.customerCompany || dto.customerHandle.split('@')[1] || '未知公司',
    country: live?.country || '未知',
    countryIso: '--',
    role: '邮箱联系人',
    contact: {
      name: live?.contactName || dto.customerName || dto.customerHandle,
      title: live?.contactTitle || '邮箱联系人',
    },
    verification: ['pending', 'pass', 'pending'],
    scores,
    stage: leadStage(live?.stage),
  }
}

function scoreRecord(value: unknown): Customer['scores'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { credibility: 0, maturity: 0, priority: 0 }
  }
  const record = value as Record<string, unknown>
  return {
    credibility: numericScore(record.credibility),
    maturity: numericScore(record.maturity),
    priority: numericScore(record.priority),
  }
}

function numericScore(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0
}

function leadStage(value: string | undefined): LeadStage {
  if (value === 'qualified') return '询盘中'
  if (value === 'in_campaign') return '已触达'
  if (value === 'verified') return '已验证'
  return value ? '已回复' : '已回复'
}

function timeLabel(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function shortDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value}B`
  if (value < 1024 * 1024) return `${Math.round(value / 1024)}KB`
  return `${(value / (1024 * 1024)).toFixed(1)}MB`
}
