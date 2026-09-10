import type { LeadStage } from '@/data/mock'
import type { LiveConversationDto } from '@/lib/email/inbox-client'
import { originalText, type TranslationKey } from '@/i18n/types'
import {
  setInboxPresentation,
  type ChatMessage,
  type Conversation,
  type InboxCustomer,
  type InboxPresentation,
} from './inbox-data'

export function mapLiveConversation(dto: LiveConversationDto): Conversation {
  const uncertain = dto.salesCategory === 'uncertain'
  const channel = dto.channel === 'linkedin' ? 'linkedin' : dto.channel === 'whatsapp' ? 'whatsapp' : 'email'
  const contactName = uncertain
    ? identityText(dto.customerName)
    : identityText(dto.customer?.contactName) ?? identityText(dto.customerName)
  const companyName = uncertain
    ? (channel === 'email' ? emailDomain(dto.customerHandle) : null)
    : identityText(dto.customer?.company)
      ?? identityText(dto.customerCompany)
      ?? (channel === 'email' ? emailDomain(dto.customerHandle) : null)
  const displayName = contactName
    ?? (companyName ? `${originalText('未识别联系人 · ')}${companyName}` : dto.customerHandle)
  const hasIncomingMessage = dto.messages.some((message) => message.direction === 'incoming')
  const customerResult = mapCustomer(dto, uncertain, { displayName, companyName, channel }, hasIncomingMessage)
  const customer = customerResult.customer
  const draft = uncertain ? null : dto.draft
  const conversation: Conversation = {
    conversationId: dto.id,
    leadId: uncertain ? null : dto.leadId ?? null,
    customerHandle: dto.customerHandle,
    displayName,
    companyName,
    customer,
    subject: dto.subject,
    externalThreadId: dto.externalThreadId,
    canReply: dto.canReply !== false,
    channel,
    intent: dto.intent,
    unread: dto.unread,
    starred: dto.starred ?? false,
    read: dto.read ?? false,
    archived: dto.archived ?? false,
    time: timeLabel(dto.lastMessageAt),
    language: dto.language || originalText('未知'),
    preview: dto.preview,
    city: uncertain ? originalText('未知') : dto.customer?.city || originalText('未知'),
    messages: dto.messages.map(mapMessage),
    draft: {
      basedOn: draft?.evidence.length
        ? originalText('已验证客户与产品证据')
        : originalText('邮件上下文'),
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
      text: originalText(`${message.direction === 'incoming' ? '收到' : '发送'} ${dto.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}`),
    })),
    intentProducts: [],
    dealProbability: uncertain ? null : conversionValue(dto),
    conversion: uncertain ? {
      state: 'insufficient_data', label: originalText('证据不足'), reasons: [], asOf: null, dataCompleteness: null,
    } : conversionView(dto),
  }
  const presentation: InboxPresentation = {
    ...(contactName === null && companyName
      ? { displayName: { key: 'inbox.unidentifiedContactAtCompany', vars: { company: companyName } } }
      : {}),
    ...(companyName === null ? { companyName: { key: 'inbox.unknownCompany' } } : {}),
    ...(dto.language ? {} : { language: { key: 'inbox.unknown' } }),
    ...((uncertain || !dto.customer?.city) ? { city: { key: 'inbox.unknown' } } : {}),
    ...customerResult.presentation,
    draftBasedOn: { key: draft?.evidence.length ? 'inbox.verifiedCustomerProductEvidence' : 'inbox.emailContext' },
    touchTimeline: dto.messages.slice(-4).map((message) => ({
      key: message.direction === 'incoming'
        ? dto.channel === 'whatsapp' ? 'inbox.timelineReceivedWhatsapp' : 'inbox.timelineReceivedEmail'
        : dto.channel === 'whatsapp' ? 'inbox.timelineSentWhatsapp' : 'inbox.timelineSentEmail',
    })),
    conversionLabel: { key: uncertain
      ? 'inbox.insufficientEvidence'
      : dto.conversionState === 'calibrated'
        ? 'inbox.calibrated'
        : dto.conversionEstimate?.state === 'estimated'
          ? 'inbox.ruleEstimate'
          : 'inbox.insufficientEvidence' },
  }
  return setInboxPresentation(conversation, presentation)
}

export function preserveSelectedConversation(
  currentId: string | null,
  conversations: readonly Conversation[],
): string | null {
  if (currentId && conversations.some((conversation) => conversation.conversationId === currentId)) return currentId
  return conversations[0]?.conversationId ?? null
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
        ...(message.translatedText ? { translated: message.translatedText } : {}),
        ...(message.translatedLanguage ? { translatedLanguage: message.translatedLanguage } : {}),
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

function mapCustomer(
  dto: LiveConversationDto,
  uncertain: boolean,
  identity: {
    displayName: string
    companyName: string | null
    channel: Conversation['channel']
  },
  hasIncomingMessage: boolean,
): { customer: InboxCustomer; presentation: InboxPresentation } {
  const fallbackRole = identity.channel === 'whatsapp'
    ? originalText('WhatsApp 联系人')
    : identity.channel === 'linkedin' ? originalText('LinkedIn 联系人') : originalText('邮箱联系人')
  const fallbackRoleKey = identity.channel === 'whatsapp'
    ? 'inbox.whatsappContact'
    : identity.channel === 'linkedin' ? 'inbox.linkedinContact' : 'inbox.emailContact'
  if (uncertain) {
    const stage = leadStage(undefined, hasIncomingMessage)
    return { customer: {
      id: dto.id,
      company: identity.companyName ?? originalText('未知公司'),
      country: originalText('未知'),
      countryIso: '--',
      role: fallbackRole,
      contact: { name: identity.displayName, title: fallbackRole },
      verification: ['pending', 'pending', 'pending'],
      scores: { credibility: null, maturity: null, priority: null },
      stage,
    }, presentation: {
      ...(identity.companyName === null ? { customerCompany: { key: 'inbox.unknownCompany' } } : {}),
      customerCountry: { key: 'inbox.unknown' },
      customerTitle: { key: fallbackRoleKey },
      customerStage: { key: stageKey(stage) },
    } }
  }
  const live = dto.customer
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
  const contactTitle = identityText(live?.contactTitle)
  const stage = leadStage(live?.stage, hasIncomingMessage)
  return { customer: {
    id: dto.id,
    company: identity.companyName ?? originalText('未知公司'),
    country: live?.country || originalText('未知'),
    countryIso: '--',
    role: fallbackRole,
    contact: {
      name: identity.displayName,
      title: contactTitle ?? fallbackRole,
    },
    verification: ['pending', 'pass', 'pending'],
    scores,
    stage,
  }, presentation: {
    ...(identity.companyName === null ? { customerCompany: { key: 'inbox.unknownCompany' } } : {}),
    ...(!live?.country ? { customerCountry: { key: 'inbox.unknown' } } : {}),
    ...(contactTitle === null ? { customerTitle: { key: fallbackRoleKey } } : {}),
    customerStage: { key: stageKey(stage) },
  } }
}

function identityText(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ''
  return normalized && normalized !== originalText('待补全联系人') ? normalized : null
}

function emailDomain(handle: string): string | null {
  const separator = handle.lastIndexOf('@')
  if (separator <= 0 || separator === handle.length - 1) return null
  return identityText(handle.slice(separator + 1).toLowerCase())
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
    return { state: 'calibrated', label: originalText('已校准'), reasons: [], asOf: dto.scoreUpdatedAt ?? null, dataCompleteness: null }
  }
  const estimate = dto.conversionEstimate
  if (estimate?.state === 'estimated') {
    return {
      state: 'estimated', label: originalText('规则估计'), reasons: estimate.reasons,
      asOf: estimate.asOf, dataCompleteness: estimate.dataCompleteness,
    }
  }
  return { state: 'insufficient_data', label: originalText('证据不足'), reasons: estimate?.reasons ?? [], asOf: null, dataCompleteness: estimate?.dataCompleteness ?? null }
}

function calibratedConversion(dto: LiveConversationDto): number | null {
  if (dto.conversionState !== 'calibrated') return null
  const value = dto.conversionProbability
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(Math.max(0, Math.min(1, value)) * 100)
}

function leadStage(value: string | undefined, hasIncomingMessage: boolean): LeadStage {
  if (hasIncomingMessage) return originalText('已回复')
  if (value === 'new') return originalText('新发现')
  if (value === 'qualified' || value === 'verified') return originalText('已验证')
  if (value === 'in_campaign') return originalText('已触达')
  return originalText('新发现')
}

function stageKey(stage: LeadStage): TranslationKey {
  if (stage === originalText('新发现')) return 'inbox.stageNew'
  if (stage === originalText('询盘中')) return 'inbox.stageInquiry'
  if (stage === originalText('已触达')) return 'inbox.stageContacted'
  if (stage === originalText('已验证')) return 'inbox.stageVerified'
  return 'inbox.stageReplied'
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
