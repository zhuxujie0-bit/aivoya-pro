import { Prisma, type PrismaClient } from "@prisma/client"

import { ownershipPrismaWhere } from "../lead-ownership"
import type { ConversationEvidenceContext } from "../inbound-email-ai"
import {
  normalizeEmailSubject,
  orderedThreadCandidates,
  type ParsedInboundEmail,
} from "../inbound-email-message"
import {
  normalizeIdentityEmail,
  type ContactIdentityMatch,
} from "../crm/email-identity-resolution"
import type { RequestActor } from "../request-actor"
import type { LiveConversationRecord } from "./repository-contracts"
import {
  inboxIntent,
  normalizedIdentityText,
  readDraft,
  type BatchedConversationRelations,
  type LiveConversationAttachmentRow,
  type LiveConversationIdentity,
  type LiveConversationLeadRow,
  type LiveConversationMessageRow,
} from "./repository-internals"

export function applyConversationUserStates(
  conversations: readonly LiveConversationRecord[],
  actor: RequestActor | string,
  states: ReadonlyArray<{
    tenantId: string
    conversationId: string
    userId: string
    starred: boolean
    readAt: Date | null
    archivedAt: Date | null
  }>,
): LiveConversationRecord[] {
  const actorTenantId = typeof actor === "string" ? actor : actor.tenantId
  const actorUserId = typeof actor === "string" ? null : actor.userId
  const byConversation = new Map(
    states
      .filter((state) => state.tenantId === actorTenantId && state.userId === actorUserId)
      .map((state) => [state.conversationId, state]),
  )
  return conversations
    .map((conversation) => {
      const state = byConversation.get(conversation.id)
      return {
        ...conversation,
        starred: state?.starred ?? false,
        read: Boolean(state?.readAt),
        archived: Boolean(state?.archivedAt),
      }
    })
    .sort((left, right) => Number(Boolean(right.starred)) - Number(Boolean(left.starred)))
}

/**
 * Ownership filter for email conversations. System/admin actors are
 * unrestricted; members see conversations that are (a) explicitly owned by
 * them, (b) linked to a lead they can see (created by them OR assigned to one
 * of their workspace-member rows — same rule as the lead pool), or (c) spawned
 * by a campaign they created. A brand-new member therefore sees zero rows.
 */
export async function memberConversationWhere(
  client: PrismaClient,
  actor: RequestActor | string,
): Promise<Prisma.ConversationWhereInput> {
  if (typeof actor === "string" || actor.role === "admin") return {}
  const tenantId = actor.tenantId
  const ownership = await ownershipPrismaWhere(client, tenantId, { userId: actor.userId })
  const [myLeads, myCampaigns] = await Promise.all([
    client.lead.findMany({ where: { tenantId, ...ownership }, select: { id: true } }),
    client.campaign.findMany({ where: { tenantId, createdByUserId: actor.userId }, select: { id: true } }),
  ])
  return {
    OR: [
      { ownerUserId: actor.userId },
      ...(myLeads.length ? [{ leadId: { in: myLeads.map((lead) => lead.id) } }] : []),
      ...(myCampaigns.length ? [{ campaignId: { in: myCampaigns.map((campaign) => campaign.id) } }] : []),
    ],
  }
}

export async function listNonEmailConversations(
  client: PrismaClient,
  actor: RequestActor | string,
  legacyActor?: RequestActor,
): Promise<LiveConversationRecord[]> {
  const tenantId = typeof actor === "string" ? actor : actor.tenantId
  const actorFilter = nonEmailConversationWhere(actor, legacyActor)
  const rows = await client.conversation.findMany({
    where: { tenantId, channel: { in: ["linkedin", "whatsapp"] }, ...actorFilter },
    orderBy: { lastMessageAt: "desc" },
  })
  const relations = await loadConversationRelations(client, tenantId, rows)
  const [evidenceBySender, linkedLeads] = await Promise.all([
    loadEvidenceBatch(client, tenantId, rows),
    loadConversationLeads(client, tenantId, rows),
  ])
  const linkedIdentities = await loadLeadIdentitiesBatch(client, tenantId, linkedLeads)
  const result: LiveConversationRecord[] = []
  for (const row of rows) {
    const messages = relations.messagesByConversation.get(row.id) ?? []
    const context = evidenceBySender.get(normalizeIdentityEmail(row.customerHandle)) ?? { evidence: [] }
    const linkedLead = row.leadId ? linkedLeads.get(row.leadId) ?? null : null
    const linkedIdentity = linkedLead
      ? linkedIdentities.get(leadIdentityKey(linkedLead.companyId, linkedLead.contactId)) ?? null
      : null
    const customerName = normalizedIdentityText(linkedIdentity?.contact?.fullName)
      ?? normalizedIdentityText(context.contact?.fullName)
      ?? normalizedIdentityText(row.customerName)
    const customerCompany = normalizedIdentityText(linkedIdentity?.company?.name)
      ?? normalizedIdentityText(context.company?.name)
      ?? normalizedIdentityText(row.customerCompany)
    result.push({
      id: row.id,
      externalThreadId: row.externalThreadId,
      channel: row.channel === "whatsapp" ? "whatsapp" : "linkedin",
      status: row.status,
      channelAccountId: row.channelAccountId,
      ownerUserId: row.ownerUserId,
      canReply: typeof actor === "string" || actor.role === "sales",
      subject: row.subject,
      customerName: customerName ?? "",
      customerCompany,
      customerHandle: row.customerHandle,
      intent: inboxIntent(row.intent),
      language: row.language,
      preview: row.preview,
      unread: messages.filter((message) => message.direction === "incoming" && !message.readAt).length,
      aiNote: row.aiNote,
      confidence: row.classificationConfidence,
      salesCategory: "customer_buyer",
      salesClassificationConfidence: row.salesCategoryConfidence,
      leadId: linkedLead?.id ?? null,
      lastMessageAt: row.lastMessageAt.toISOString(),
      draft: readDraft(row.aiDraft),
      messages: messages.map((message) => ({
        id: message.id,
        direction: message.direction === "outgoing" ? "outgoing" : "incoming",
        text: message.originalText,
        status: message.status,
        createdAt: (message.receivedAt ?? message.sentAt ?? message.createdAt).toISOString(),
        translatedText: message.translatedText,
        translatedLanguage: message.translatedLanguage,
        translatedAt: message.translatedAt?.toISOString() ?? null,
        ...((relations.attachmentsByMessage.get(message.id) ?? [])[0] ? {
          attachment: {
            name: (relations.attachmentsByMessage.get(message.id) ?? [])[0]!.fileName,
            mimeType: (relations.attachmentsByMessage.get(message.id) ?? [])[0]!.mimeType,
            size: (relations.attachmentsByMessage.get(message.id) ?? [])[0]!.size,
            url: `/api/v1/attachments/${encodeURIComponent((relations.attachmentsByMessage.get(message.id) ?? [])[0]!.id)}/content`,
          },
        } : {}),
        attachments: (relations.attachmentsByMessage.get(message.id) ?? []).map((attachment) => ({
          name: attachment.fileName,
          mimeType: attachment.mimeType,
          size: attachment.size,
          url: `/api/v1/attachments/${encodeURIComponent(attachment.id)}/content`,
        })),
      })),
      ...(linkedIdentity?.contact || context.contact ? {
        customer: {
          company: customerCompany,
          country: linkedIdentity?.company?.country ?? context.company?.country ?? "",
          city: linkedIdentity?.company?.city ?? context.company?.city ?? "",
          contactName: customerName ?? "",
          contactTitle: linkedIdentity?.contact?.title ?? context.contact?.title ?? "",
          stage: linkedLead?.stage ?? context.lead?.stage ?? "new",
          scores: linkedLead?.scores ?? context.lead?.scores ?? {},
        },
      } : {}),
    })
  }
  return result
}

export function nonEmailConversationWhere(
  actor: RequestActor | string,
  legacyActor?: RequestActor,
): Prisma.ConversationWhereInput {
  if (typeof actor === "string" || actor.role === "admin") return {}
  return {
    OR: [
      { ownerUserId: actor.userId },
      ...(legacyActor?.tenantId === actor.tenantId && legacyActor.userId === actor.userId
        ? [{ ownerUserId: null }]
        : []),
    ],
  }
}

export async function loadConversationRelations(
  client: PrismaClient,
  tenantId: string,
  rows: ReadonlyArray<{ id: string }>,
): Promise<BatchedConversationRelations> {
  const conversationIds = rows.map((row) => row.id)
  if (!conversationIds.length) {
    return {
      messagesByConversation: new Map(),
      attachmentsByMessage: new Map(),
    }
  }

  const messages = await client.message.findMany({
    where: { tenantId, conversationId: { in: conversationIds } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      conversationId: true,
      direction: true,
      originalText: true,
      status: true,
      readAt: true,
      createdAt: true,
      receivedAt: true,
      sentAt: true,
      translatedText: true,
      translatedLanguage: true,
      translatedAt: true,
    },
  })
  const messagesByConversation = new Map<string, LiveConversationMessageRow[]>()
  for (const message of messages) {
    const items = messagesByConversation.get(message.conversationId) ?? []
    items.push(message)
    messagesByConversation.set(message.conversationId, items)
  }

  const messageIds = messages.map((message) => message.id)
  if (!messageIds.length) {
    return { messagesByConversation, attachmentsByMessage: new Map() }
  }
  const attachments = await client.attachment.findMany({
    where: { messageId: { in: messageIds } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      messageId: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  })
  const attachmentsByMessage = new Map<string, LiveConversationAttachmentRow[]>()
  for (const attachment of attachments) {
    const items = attachmentsByMessage.get(attachment.messageId) ?? []
    items.push(attachment)
    attachmentsByMessage.set(attachment.messageId, items)
  }
  return { messagesByConversation, attachmentsByMessage }
}

export async function loadConversationLeads(
  client: PrismaClient,
  tenantId: string,
  rows: ReadonlyArray<{ leadId: string | null }>,
): Promise<Map<string, LiveConversationLeadRow>> {
  const leadIds = [...new Set(rows.flatMap((row) => row.leadId ? [row.leadId] : []))]
  if (!leadIds.length) return new Map()
  const leads = await client.lead.findMany({
    where: { tenantId, id: { in: leadIds } },
    select: {
      id: true,
      companyId: true,
      contactId: true,
      currentCredibilityScore: true,
      currentMaturityScore: true,
      currentPriorityScore: true,
      stage: true,
      verificationStatus: true,
      conversionProbability: true,
      conversionState: true,
      scoreUpdatedAt: true,
      scores: true,
    },
  })
  return new Map(leads.map((lead) => [lead.id, lead]))
}

export function leadIdentityKey(companyId: string, contactId: string | null): string {
  return JSON.stringify([companyId, contactId])
}

export async function loadLeadIdentitiesBatch(
  client: PrismaClient,
  tenantId: string,
  leads: ReadonlyMap<string, LiveConversationLeadRow>,
): Promise<Map<string, LiveConversationIdentity>> {
  const uniqueLeads = [...new Map(
    [...leads.values()].map((lead) => [leadIdentityKey(lead.companyId, lead.contactId), lead]),
  ).values()]
  if (!uniqueLeads.length) return new Map()
  const companyIds = [...new Set(uniqueLeads.map((lead) => lead.companyId))]
  const contactIds = [...new Set(uniqueLeads.flatMap((lead) => lead.contactId ? [lead.contactId] : []))]
  const [companies, contacts] = await Promise.all([
    client.company.findMany({
      where: { tenantId, id: { in: companyIds } },
      select: { id: true, name: true, country: true, city: true },
    }),
    contactIds.length
      ? client.contact.findMany({
          where: { tenantId, id: { in: contactIds } },
          select: { id: true, companyId: true, fullName: true, title: true },
        })
      : Promise.resolve([]),
  ])
  const companyById = new Map(companies.map((company) => [company.id, company]))
  const contactById = new Map(contacts.map((contact) => [contact.id, contact]))
  return new Map(uniqueLeads.map((lead) => {
    const contact = contactById.get(lead.contactId ?? "")
    return [leadIdentityKey(lead.companyId, lead.contactId), {
      company: companyById.get(lead.companyId) ?? null,
      contact: contact?.companyId === lead.companyId ? contact : null,
    }]
  }))
}

export async function loadEvidenceBatch(
  client: PrismaClient,
  tenantId: string,
  rows: ReadonlyArray<{ customerHandle: string }>,
): Promise<Map<string, ConversationEvidenceContext>> {
  const senders = [...new Set(rows.map((row) => normalizeIdentityEmail(row.customerHandle)).filter(Boolean))]
  if (!senders.length) return new Map()

  const contacts = (await client.contact.findMany({
    where: { tenantId, email: { not: null } },
    orderBy: { id: "asc" },
    select: { id: true, companyId: true, fullName: true, title: true, email: true },
  }))
  const contactsBySender = new Map<string, typeof contacts>()
  for (const sender of senders) {
    contactsBySender.set(
      sender,
      contacts.filter((contact) => normalizeIdentityEmail(contact.email ?? "") === sender),
    )
  }
  const matchedContacts = senders
    .map((sender) => contactsBySender.get(sender) ?? [])
    .filter((matches) => matches.length === 1)
    .map((matches) => matches[0]!)
  if (!matchedContacts.length) return new Map(senders.map((sender) => [sender, { evidence: [] }]))

  const companyIds = [...new Set(matchedContacts.map((contact) => contact.companyId))]
  const contactIds = matchedContacts.map((contact) => contact.id)
  const [companies, leads] = await Promise.all([
    client.company.findMany({
      where: { tenantId, id: { in: companyIds } },
      select: { id: true, name: true, country: true, city: true },
    }),
    client.lead.findMany({
      where: { tenantId, contactId: { in: contactIds } },
      orderBy: { id: "asc" },
      select: { id: true, companyId: true, contactId: true, stage: true, scores: true },
    }),
  ])
  const companyById = new Map(companies.map((company) => [company.id, company]))
  const leadsByContact = new Map<string, typeof leads>()
  for (const lead of leads) {
    if (!lead.contactId) continue
    const items = leadsByContact.get(lead.contactId) ?? []
    items.push(lead)
    leadsByContact.set(lead.contactId, items)
  }
  const validContacts = matchedContacts.flatMap((contact) => {
    const company = companyById.get(contact.companyId)
    const contactLeads = leadsByContact.get(contact.id) ?? []
    const lead = contactLeads.length === 1 ? contactLeads[0]! : undefined
    return company && contactLeads.length <= 1 && (!lead || lead.companyId === contact.companyId)
      ? [{ contact, company, lead }]
      : []
  })
  if (!validContacts.length) return new Map(senders.map((sender) => [sender, { evidence: [] }]))

  const evidence = await client.leadEvidence.findMany({
    where: {
      tenantId,
      OR: [
        { contactId: { in: validContacts.map(({ contact }) => contact.id) } },
        { companyId: { in: [...new Set(validContacts.map(({ company }) => company.id))] } },
        ...validContacts.flatMap(({ lead }) => lead ? [{ leadId: lead.id }] : []),
      ],
    },
    orderBy: [{ confidence: "desc" }, { capturedAt: "desc" }],
    select: { contactId: true, companyId: true, leadId: true, claim: true, confidence: true, providerId: true },
  })
  const result = new Map<string, ConversationEvidenceContext>()
  for (const sender of senders) {
    const contact = contactsBySender.get(sender)?.[0]
    const valid = validContacts.find((candidate) => candidate.contact.id === contact?.id)
    if (!valid) {
      result.set(sender, { evidence: [] })
      continue
    }
    const matchingEvidence = evidence
      .filter((item) => item.contactId === valid.contact.id
        || item.companyId === valid.company.id
        || (valid.lead ? item.leadId === valid.lead.id : false))
      .slice(0, 12)
    result.set(sender, {
      contact: {
        id: valid.contact.id,
        fullName: valid.contact.fullName,
        title: valid.contact.title ?? "",
        email: valid.contact.email ?? sender,
      },
      company: {
        id: valid.company.id,
        name: valid.company.name,
        country: valid.company.country ?? "",
        city: valid.company.city ?? "",
      },
      ...(valid.lead ? { lead: { id: valid.lead.id, stage: valid.lead.stage, scores: valid.lead.scores } } : {}),
      evidence: matchingEvidence.map((item) => ({
        claim: item.claim,
        confidence: item.confidence,
        providerId: item.providerId,
      })),
    })
  }
  return result
}

export function averageFirstResponseMinutes(
  messages: ReadonlyArray<{
    conversationId: string
    direction: string
    createdAt: Date
    receivedAt: Date | null
    sentAt: Date | null
  }>,
): number | null {
  const responseMinutes: number[] = []
  let currentConversationId: string | null = null
  let firstIncomingAt: number | null = null
  let hasResponseForConversation = false
  for (const message of messages) {
    if (message.conversationId !== currentConversationId) {
      currentConversationId = message.conversationId
      firstIncomingAt = null
      hasResponseForConversation = false
    }
    const timestamp = (message.direction === "incoming" ? message.receivedAt : message.sentAt)?.getTime()
      ?? message.createdAt.getTime()
    if (message.direction === "incoming" && firstIncomingAt === null && !hasResponseForConversation) {
      firstIncomingAt = timestamp
    } else if (message.direction === "outgoing" && firstIncomingAt !== null && timestamp >= firstIncomingAt) {
      responseMinutes.push((timestamp - firstIncomingAt) / 60_000)
      firstIncomingAt = null
      hasResponseForConversation = true
    }
  }
  if (!responseMinutes.length) return null
  const average = responseMinutes.reduce((sum, value) => sum + value, 0) / responseMinutes.length
  return Math.round(average * 10) / 10
}

export async function findInboundConversation(
  client: PrismaClient,
  tenantId: string,
  message: ParsedInboundEmail,
  channelAccountId?: string,
): Promise<{ id: string } | null> {
  const headerCandidates = orderedThreadCandidates(message)
  if (headerCandidates.length) {
    const parent = await client.message.findFirst({
      where: {
        tenantId,
        ...(channelAccountId ? { channelAccountId } : {}),
        OR: [
          { rfcMessageId: { in: headerCandidates } },
          { providerMessageId: { in: headerCandidates } },
        ],
      },
      select: { conversationId: true },
      orderBy: { createdAt: "desc" },
    })
    if (parent) return { id: parent.conversationId }
  }

  const candidates = await client.conversation.findMany({
    where: {
      tenantId,
      channel: "email",
      ...(channelAccountId ? { channelAccountId } : {}),
      customerHandle: message.fromAddress,
      status: { in: ["open", "waiting"] },
    },
    select: { id: true, subject: true },
    orderBy: { lastMessageAt: "desc" },
  })
  const fallback = candidates.find((candidate) =>
    normalizeEmailSubject(candidate.subject) === message.normalizedSubject)
  return fallback ? { id: fallback.id } : null
}

export async function hasVerifiedOutboundParent(
  client: PrismaClient,
  tenantId: string,
  message: ParsedInboundEmail,
): Promise<boolean> {
  const headerCandidates = orderedThreadCandidates(message)
  if (!headerCandidates.length) return false
  const parent = await client.message.findFirst({
    where: {
      tenantId,
      channel: "email",
      direction: "outgoing",
      OR: [
        { rfcMessageId: { in: headerCandidates } },
        { providerMessageId: { in: headerCandidates } },
      ],
    },
    select: { id: true },
  })
  return Boolean(parent)
}

export async function hasCampaignRecipientLink(
  client: PrismaClient,
  tenantId: string,
  campaignId: string,
  exactContacts: readonly ContactIdentityMatch[],
): Promise<{ campaignId: string; leadId: string } | null> {
  const leadIds = [...new Set(exactContacts.flatMap((contact) => contact.leadIds))]
  return campaignRecipientLink(client, tenantId, campaignId, leadIds)
}

export async function campaignRecipientLink(
  client: PrismaClient,
  tenantId: string,
  campaignId: string,
  leadIds: readonly string[],
): Promise<{ campaignId: string; leadId: string } | null> {
  if (!leadIds.length) return null
  const candidateLeadIds = [...leadIds]
  const campaign = await client.campaign.findFirst({
    where: { tenantId, id: campaignId },
    select: { id: true },
  })
  if (!campaign) return null
  const [audience, sendJob] = await Promise.all([
    client.campaignAudience.findFirst({
      where: { tenantId, campaignId, leadId: { in: candidateLeadIds } },
      select: { leadId: true },
      orderBy: { leadId: "asc" },
    }),
    client.sendJob.findFirst({
      where: { tenantId, campaignId, leadId: { in: candidateLeadIds } },
      select: { leadId: true },
      orderBy: { leadId: "asc" },
    }),
  ])
  const leadId = audience?.leadId ?? sendJob?.leadId
  return leadId ? { campaignId, leadId } : null
}

