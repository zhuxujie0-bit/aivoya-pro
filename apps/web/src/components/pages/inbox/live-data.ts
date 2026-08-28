import type { LeadStage } from '@/data/mock'
import type { LiveConversationDto } from '@/lib/email/inbox-client'
import type { ChatMessage, Conversation, InboxCustomer } from './inbox-data'

export function mapLiveConversation(dto: LiveConversationDto): Conversation {
  const uncertain = dto.salesCategory === 'uncertain'
  const customer = mapCustomer(dto, uncertain)
  const draft = uncertain ? null : dto.draft
  return {
    customerId: dto.id,
    customer,
    subject: dto.subject,
    customerHandle: dto.customerHandle,
    externalThreadId: dto.externalThreadId,
    canReply: dto.canReply !== false,
    channel: dto.channel === 'linkedin' ? 'linkedin' : dto.channel === 'whatsapp' ? 'whatsapp' : 'email',
    intent: dto.intent,
    unread: dto.unread,
    time: timeLabel(dto.lastMessageAt),
    language: dto.language || '未知',
    preview: dto.preview,
    city: uncertain ? '未知' : dto.customer?.city || '未知',
    messages: dto.messages.map(mapMessage),
    draft: {
      basedOn: draft?.evidence.length ? '已验证客户与产品证据' : '邮件上下文',
      paragraphs: draft?.paragraphs ?? [],
      evidence: (draft?.evidence ?? []).map((evidence) => ({
        file: evidence.providerId,
        type: 'record' as const,
        summary: evidence.claim,
        confidence: Math.round(evidence.confidence * 100),
        time: timeLabel(dto.lastMessageAt),
      })),
    },
    aiNote: uncertain ? '' : dto.aiNote ?? '',
    touchTimeline: dto.messages.slice(-4).map((message) => ({
      date: shortDate(message.createdAt),
      text: `${message.direction === 'incoming' ? '收到' : '发送'} ${dto.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}`,
    })),
    intentProducts: [],
    dealProbability: uncertain ? null : conversionValue(dto),
    conversion: uncertain ? {
      state: 'insufficient_data', label: '证据不足', reasons: [], asOf: null, dataCompleteness: null,
    } : conversionView(dto),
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
    ? {
        name: message.attachment.name,
        size: formatBytes(message.attachment.size),
        ...(message.attachment.mimeType ? { mimeType: message.attachment.mimeType } : {}),
        ...(message.attachment.url ? { url: message.attachment.url } : {}),
      }
    : undefined
  const attachments = (message.attachments ?? []).map((attachment) => ({
    name: attachment.name,
    size: formatBytes(attachment.size),
    mimeType: attachment.mimeType,
    ...(attachment.url ? { url: attachment.url } : {}),
  }))
  return message.direction === 'incoming'
    ? {
        id: message.id,
        from: 'customer',
        time: timeLabel(message.createdAt),
        original: message.text,
        deliveryStatus: message.status,
        ...(attachment ? { attachment } : {}),
        ...(attachments.length ? { attachments } : {}),
      }
    : {
        id: message.id,
        from: 'me',
        time: timeLabel(message.createdAt),
        text: message.text,
        deliveryStatus: message.status,
        ...(attachment ? { attachment } : {}),
        ...(attachments.length ? { attachments } : {}),
      }
}

function mapCustomer(dto: LiveConversationDto, uncertain: boolean): InboxCustomer {
  if (uncertain) {
    const sender = dto.customerName || dto.customerHandle
    return {
      id: dto.id,
      company: sender,
      country: '未知',
      countryIso: '--',
      role: '邮箱联系人',
      contact: { name: sender, title: '邮箱联系人' },
      verification: ['pending', 'pending', 'pending'],
      scores: { credibility: null, maturity: null, priority: null },
      stage: '已回复',
    }
  }
  const live = dto.customer
  const fallbackRole = dto.channel === 'whatsapp' ? 'WhatsApp 联系人' : '邮箱联系人'
  const persistedScores = {
    credibility: numericScore(dto.credibilityScore),
    maturity: numericScore(dto.maturityScore),
    priority: numericScore(dto.priorityScore),
  }
  const hasPersistedScores = ['credibilityScore', 'maturityScore', 'priorityScore']
    .some((key) => key in dto)
  const scores = hasPersistedScores
    ? persistedScores
    : scoreRecord(live?.scores)
  return {
    id: dto.id,
    company: live?.company || dto.customerCompany || dto.customerHandle.split('@')[1] || '未知公司',
    country: live?.country || '未知',
    countryIso: '--',
    role: fallbackRole,
    contact: {
      name: live?.contactName || dto.customerName || dto.customerHandle,
      title: live?.contactTitle || fallbackRole,
    },
    verification: ['pending', 'pass', 'pending'],
    scores,
    stage: leadStage(live?.stage),
  }
}

function numericScore(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null
}

function scoreRecord(value: unknown): InboxCustomer['scores'] {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  return {
    credibility: numericScore(typeof record.credibility === 'number' ? record.credibility : null),
    maturity: numericScore(typeof record.maturity === 'number' ? record.maturity : null),
    priority: numericScore(typeof record.priority === 'number' ? record.priority : null),
  }
}

function conversionValue(dto: LiveConversationDto): number | null {
  const calibrated = calibratedConversion(dto)
  if (calibrated !== null) return calibrated
  const estimate = dto.conversionEstimate
  return estimate?.state === 'estimated' && typeof estimate.valuePercent === 'number'
    ? Math.round(Math.max(0, Math.min(100, estimate.valuePercent)))
    : null
}

function conversionView(dto: LiveConversationDto): NonNullable<Conversation['conversion']> {
  const calibrated = calibratedConversion(dto)
  if (calibrated !== null) {
    return { state: 'calibrated', label: '已校准', reasons: [], asOf: dto.scoreUpdatedAt ?? null, dataCompleteness: null }
  }
  const estimate = dto.conversionEstimate
  if (estimate?.state === 'estimated') {
    return {
      state: 'estimated', label: '规则估计', reasons: estimate.reasons,
      asOf: estimate.asOf, dataCompleteness: estimate.dataCompleteness,
    }
  }
  return { state: 'insufficient_data', label: '证据不足', reasons: estimate?.reasons ?? [], asOf: null, dataCompleteness: estimate?.dataCompleteness ?? null }
}

function calibratedConversion(dto: LiveConversationDto): number | null {
  if (dto.conversionState !== 'calibrated') return null
  const value = dto.conversionProbability
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(Math.max(0, Math.min(1, value)) * 100)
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
