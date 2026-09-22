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

/**
 * 会话身份的三级降级口径：联系人姓名 → 公司名（邮箱渠道可退到邮箱域名）→ 邮箱地址本身。
 * **每一级都经 identityText 归一**——空串、占位符哨兵一律算「没有这条信息」，才会继续降级。
 *
 * 抽成导出函数，是因为工作台「最近询盘」原先自己写了一套 `?? ` 链。服务端把
 * customerName/customerCompany/customerHandle 都声明成 string（非 nullable，无值时是空串），
 * 而 `??` 只拦 null/undefined、对空串无效：于是那条链在第一项就停住，后面几级全是死代码，
 * 首页把有邮箱地址的真实会话渲染成一整片空白——用户无从判断是加载失败、还是真的没有这条信息。
 *
 * 注意服务端 publicLiveConversation 只归一化了 customerName / customerCompany / customer.*，
 * **唯独 customerHandle 是原样透传的**，所以这里必须自己兜住它。
 */
export function conversationIdentityParts(dto: LiveConversationDto): {
  contactName: string | null
  companyName: string | null
  handle: string | null
} {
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
  return { contactName, companyName, handle: identityText(dto.customerHandle) }
}

export function mapLiveConversation(dto: LiveConversationDto): Conversation {
  const uncertain = dto.salesCategory === 'uncertain'
  const channel = dto.channel === 'linkedin' ? 'linkedin' : dto.channel === 'whatsapp' ? 'whatsapp' : 'email'
  const { contactName, companyName, handle } = conversationIdentityParts(dto)
  // 逐级降级到「我们确实掌握的那条信息」，而不是宣告自己没掌握：
  // 联系人姓名 → 公司名（或邮箱域名）→ 邮箱地址本身。收件人只有公司邮箱、没有具体对接人，
  // 是外贸开发信的常态，不是识别失败；写「未识别联系人」等于把我们的数据缺口讲成产品缺陷。
  //
  // 但三级全空时必须给一个**看得见的**兜底：原先这里直接用 dto.customerHandle，
  // handle 是空串时整行就只剩一个头像和空白，看起来像渲染坏了。
  const displayName = contactName ?? companyName ?? handle ?? originalText('未知联系人')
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
    // 没探到就留空，渲染层整段省略；写「未知」等于向客户宣告我们没做到。
    // 注意：历史数据里后端把「未知/unknown」当值写进了 Conversation.language，
    // 所以不能只判空——这类哨兵值同样要当作「没有这条信息」。
    language: placeholderFreeText(dto.language),
    preview: dto.preview,
    city: uncertain ? '' : placeholderFreeText(dto.customer?.city),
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
    // 缺联系人姓名时不再套「未识别联系人 · 公司」——displayName 已降级为公司名/邮箱域名。
    // 缺公司、语言、城市时也不再翻译成「未知」：这些字段留空，由渲染层省略。
    ...customerResult.presentation,
    // 三级身份全空才走到这里。留空会渲染成一行只有头像的空白，用户读不出是没数据还是没加载出来。
    ...(contactName === null && companyName === null && handle === null
      ? { displayName: { key: 'inbox.unknownContact' as const } }
      : {}),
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
      company: identity.companyName ?? '',
      country: '',
      countryIso: '--',
      role: fallbackRole,
      contact: { name: identity.displayName, title: fallbackRole },
      verification: ['pending', 'pending', 'pending'],
      scores: { credibility: null, maturity: null, priority: null },
      stage,
    }, presentation: {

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
    company: identity.companyName ?? '',
    country: placeholderFreeText(live?.country),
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

    ...(!live?.country ? { customerCountry: { key: 'inbox.unknown' } } : {}),
    ...(contactTitle === null ? { customerTitle: { key: fallbackRoleKey } } : {}),
    customerStage: { key: stageKey(stage) },
  } }
}

/**
 * 后端历史上把「未知 / unknown / N/A」当成值写进了 Conversation 的部分字段
 * （language 就是一例），所以判空拦不住它们。这些是「我们没拿到这条信息」的哨兵，
 * 不是内容本身——一律归零，由渲染层整段省略，而不是显示给客户看。
 */
const MISSING_VALUE_SENTINELS = new Set(['未知', '未识别', 'unknown', 'n/a', 'na', '-', '--'])

function placeholderFreeText(value: string | null | undefined): string {
  const normalized = value?.trim() ?? ''
  return MISSING_VALUE_SENTINELS.has(normalized.toLowerCase()) ? '' : normalized
}

function identityText(value: string | null | undefined): string | null {
  const normalized = placeholderFreeText(value)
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
