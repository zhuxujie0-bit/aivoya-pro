import { Prisma } from "@prisma/client"

import {
  EmailIdentityRollbackError,
  normalizeIdentityEmail,
  resolveAcceptedEmailIdentity,
} from "../crm/email-identity-resolution"
import { createPrismaCrmRepository } from "../crm/crm-prisma-repository"
import { enqueueLeadScoreJob } from "../crm/lead-score-prisma-repository"
import { estimateConversion } from "../crm/conversion-estimator"
import { ensureEmailClassificationOverride } from "../email/email-classification-prisma-repository"
import { SALES_MAIL_CATEGORIES, type SalesMailCategory } from "../email/sales-mail-types"
import {
  InboundEmailRepositoryError,
  type AiDraftClaimResult,
  type InboundEmailRepository,
  type LiveConversationCounts,
  type LiveConversationRecord,
} from "./repository-contracts"
import {
  applyConversationUserStates,
  averageFirstResponseMinutes,
  loadConversationLeads,
  loadConversationRelations,
  loadEvidenceBatch,
  loadLeadIdentitiesBatch,
  leadIdentityKey,
  listNonEmailConversations,
  memberConversationWhere,
  nonEmailConversationWhere,
} from "./conversation-queries"
import {
  AI_DRAFT_CLAIM_LEASE_MS,
  AI_DRAFT_CLAIM_PREFIX,
  LIVE_CONVERSATION_LIST_LIMIT,
  aiDraftClaimToken,
  inboxIntent,
  loadEvidence,
  normalizedIdentityText,
  parseAiDraftClaim,
  readDraft,
  storedSalesCategory,
  visibleSalesCategory,
  type RepositoryDeps,
} from "./repository-internals"

/**
 * Draft/AI-claim, live conversations, reclassification, and user-state /
 * translation methods. Split out of the single `createPrismaInboundEmailRepository`
 * object literal; behavior is unchanged, closure variables become `deps` fields.
 */
export function createConversationMethods(deps: RepositoryDeps): Pick<
  InboundEmailRepository,
  | "loadConversationMessages"
  | "loadEvidenceForSender"
  | "claimAiDraftGeneration"
  | "releaseAiDraftGeneration"
  | "saveAiDraft"
  | "listLiveConversations"
  | "findLiveConversation"
  | "countLiveConversations"
  | "reclassifyConversation"
  | "updateConversationUserState"
  | "findMessageForTranslation"
  | "saveMessageTranslation"
> {
  const { client, legacyActor } = deps
  return {
    async loadConversationMessages(conversationId) {
      const rows = await client.message.findMany({
        where: { conversationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { direction: true, originalText: true },
      })
      return rows
        .filter((row): row is typeof row & { direction: "incoming" | "outgoing" } =>
          row.direction === "incoming" || row.direction === "outgoing")
        .map((row) => ({ direction: row.direction, text: row.originalText }))
    },

    async loadEvidenceForSender(tenantId, sender) {
      return loadEvidence(client, tenantId, sender)
    },

    async claimAiDraftGeneration(input) {
      return client.$transaction(async (transaction): Promise<AiDraftClaimResult> => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
            salesCategory: { in: ["customer_buyer", "qualified_prospect"] },
            leadId: { not: null },
            leadLinkStatus: "linked",
          },
          select: { leadId: true, aiDraft: true },
        })
        if (!conversation?.leadId) return { status: "ineligible" }
        const linkedLead = await transaction.lead.findFirst({
          where: { tenantId: input.tenantId, id: conversation.leadId },
          select: { id: true },
        })
        if (!linkedLead) return { status: "ineligible" }

        const latestIncoming = await transaction.message.findFirst({
          where: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            direction: "incoming",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        })
        if (!latestIncoming || latestIncoming.id !== input.expectedMessageId) {
          return { status: "stale" }
        }
        if (input.skipExisting && conversation.aiDraft !== null && latestIncoming.status === "draft-suggested") {
          return { status: "existing" }
        }

        const conversationClaims = await transaction.message.findMany({
          where: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            direction: "incoming",
            status: { startsWith: AI_DRAFT_CLAIM_PREFIX },
          },
          select: { id: true, status: true },
        })
        const anotherActiveClaim = conversationClaims.some((message) => {
          if (message.id === latestIncoming.id) return false
          const claim = parseAiDraftClaim(message.status)
          return !claim || input.claimedAt.getTime() - claim.claimedAtMs < AI_DRAFT_CLAIM_LEASE_MS
        })
        if (anotherActiveClaim) return { status: "busy" }

        const existingClaim = parseAiDraftClaim(latestIncoming.status)
        if (latestIncoming.status.startsWith(AI_DRAFT_CLAIM_PREFIX)) {
          if (!existingClaim || input.claimedAt.getTime() - existingClaim.claimedAtMs < AI_DRAFT_CLAIM_LEASE_MS) {
            return { status: "busy" }
          }
        }
        const previousStatus = existingClaim?.previousStatus ?? latestIncoming.status
        const claimToken = aiDraftClaimToken(input.claimedAt, previousStatus)
        const claimed = await transaction.message.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.expectedMessageId,
            conversationId: input.conversationId,
            direction: "incoming",
            status: latestIncoming.status,
          },
          data: { status: claimToken },
        })
        return claimed.count === 1
          ? { status: "claimed", claimToken, previousStatus }
          : { status: "busy" }
      })
    },

    async releaseAiDraftGeneration(input) {
      await client.message.updateMany({
        where: {
          tenantId: input.tenantId,
          id: input.expectedMessageId,
          conversationId: input.conversationId,
          direction: "incoming",
          status: input.claimToken,
        },
        data: { status: input.previousStatus },
      })
    },

    async saveAiDraft(input) {
      if (!input.expectedMessageId) {
        return client.$transaction(async (transaction) => {
          const latestIncoming = await transaction.message.findFirst({
            where: {
              tenantId: input.tenantId,
              conversationId: input.conversationId,
              direction: "incoming",
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { id: true },
          })
          if (!latestIncoming) return { status: "stale" as const }
          const updated = await transaction.conversation.updateMany({
            where: {
              tenantId: input.tenantId,
              id: input.conversationId,
              channel: { in: ["whatsapp", "linkedin"] },
            },
            data: {
              intent: input.intent,
              classificationConfidence: input.confidence,
              language: input.language,
              aiNote: input.aiNote,
              aiDraft: { paragraphs: input.paragraphs, evidence: input.evidence },
            },
          })
          if (updated.count !== 1) return { status: "stale" as const }
          await transaction.message.update({
            where: { id: latestIncoming.id },
            data: { status: "draft-suggested" },
          })
          return { status: "saved" as const }
        })
      }
      return client.$transaction(async (transaction): Promise<{ status: "saved" | "stale" }> => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
            salesCategory: { in: ["customer_buyer", "qualified_prospect"] },
            leadId: { not: null },
            leadLinkStatus: "linked",
          },
          select: { leadId: true },
        })
        const linkedLead = conversation?.leadId
          ? await transaction.lead.findFirst({
              where: { tenantId: input.tenantId, id: conversation.leadId },
              select: { id: true },
            })
          : null
        const latestIncoming = await transaction.message.findFirst({
          where: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            direction: "incoming",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
        if (!linkedLead || latestIncoming?.id !== input.expectedMessageId) {
          await transaction.message.updateMany({
            where: {
              tenantId: input.tenantId,
              id: input.expectedMessageId,
              conversationId: input.conversationId,
              status: input.claimToken,
            },
            data: { status: input.previousStatus },
          })
          return { status: "stale" }
        }

        const consumedClaim = await transaction.message.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.expectedMessageId,
            conversationId: input.conversationId,
            direction: "incoming",
            status: input.claimToken,
          },
          data: { status: "draft-suggested" },
        })
        if (consumedClaim.count !== 1) return { status: "stale" }

        const eligible = await transaction.conversation.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
            salesCategory: { in: ["customer_buyer", "qualified_prospect"] },
            leadId: linkedLead.id,
            leadLinkStatus: "linked",
          },
          data: {
            intent: input.intent,
            classificationConfidence: input.confidence,
            language: input.language,
            aiNote: input.aiNote,
            aiDraft: { paragraphs: input.paragraphs, evidence: input.evidence },
          },
        })
        if (eligible.count !== 1) {
          throw new Error("Conversation is not eligible for an AI draft")
        }
        return { status: "saved" }
      })
    },

    async listLiveConversations(actor, category) {
      const tenantId = typeof actor === "string" ? actor : actor.tenantId
      const categoryWhere = category === "all_valid"
        ? { OR: [
            { salesCategory: { in: ["customer_buyer", "qualified_prospect", "uncertain"] } },
            { salesCategory: null },
          ] }
        : category === "uncertain"
          ? { OR: [{ salesCategory: "uncertain" }, { salesCategory: null }] }
          : category ? { salesCategory: category } : {}
      // AND-combine with the ownership filter — both sides may carry their own OR.
      const scopeWhere = await memberConversationWhere(client, actor)
      const rows = await client.conversation.findMany({
        where: {
          tenantId,
          channel: "email",
          AND: [categoryWhere, scopeWhere],
        },
        orderBy: { lastMessageAt: "desc" },
        take: LIVE_CONVERSATION_LIST_LIMIT,
      })
      const relations = await loadConversationRelations(client, tenantId, rows)
      const visibleRows = rows.filter((row) => {
        const visibleCategory = visibleSalesCategory(row.salesCategory)
        return visibleCategory !== null && visibleCategory !== "uncertain"
      })
      const [evidenceBySender, linkedLeads] = await Promise.all([
        loadEvidenceBatch(client, tenantId, visibleRows),
        loadConversationLeads(client, tenantId, visibleRows),
      ])
      const linkedIdentities = await loadLeadIdentitiesBatch(client, tenantId, linkedLeads)
      const result: LiveConversationRecord[] = []
      for (const row of rows) {
        const messages = relations.messagesByConversation.get(row.id) ?? []
        const visibleCategory = visibleSalesCategory(row.salesCategory)
        if (!visibleCategory) continue
        const uncertain = visibleCategory === "uncertain"
        const context = uncertain ? null : evidenceBySender.get(normalizeIdentityEmail(row.customerHandle)) ?? { evidence: [] }
        const linkedLead = !uncertain && row.leadId ? linkedLeads.get(row.leadId) ?? null : null
        const linkedIdentity = linkedLead
          ? linkedIdentities.get(leadIdentityKey(linkedLead.companyId, linkedLead.contactId)) ?? null
          : null
        const customerName = normalizedIdentityText(linkedIdentity?.contact?.fullName)
          ?? normalizedIdentityText(context?.contact?.fullName)
          ?? normalizedIdentityText(row.customerName)
        const customerCompany = normalizedIdentityText(linkedIdentity?.company?.name)
          ?? normalizedIdentityText(context?.company?.name)
          ?? normalizedIdentityText(row.customerCompany)
        const draft = uncertain ? undefined : readDraft(row.aiDraft)
        const conversionState = linkedLead?.conversionState === "calibrated"
          ? "calibrated"
          : "uncalibrated"
        const conversionEstimate = linkedLead
          ? estimateConversion({
              credibility: linkedLead.currentCredibilityScore,
              maturity: linkedLead.currentMaturityScore,
              priority: linkedLead.currentPriorityScore,
              stage: linkedLead.stage,
              verificationStatus: linkedLead.verificationStatus,
              intent: row.intent,
              inboundCount: messages.filter((message) => message.direction === "incoming").length,
              outgoingCount: messages.filter((message) => message.direction === "outgoing").length,
              lastInteractionAt: row.lastMessageAt,
            })
          : undefined
        result.push({
          id: row.id,
          externalThreadId: row.externalThreadId,
          channel: "email",
          status: row.status,
          channelAccountId: row.channelAccountId,
          ownerUserId: row.ownerUserId,
          canReply: true,
          subject: row.subject,
          customerName: customerName ?? "",
          customerHandle: row.customerHandle,
          intent: inboxIntent(row.intent),
          language: row.language,
          preview: row.preview,
          unread: messages.filter((message) => message.direction === "incoming" && !message.readAt).length,
          confidence: row.classificationConfidence,
          salesCategory: visibleCategory,
          salesClassificationConfidence: row.salesCategoryConfidence,
          lastMessageAt: row.lastMessageAt.toISOString(),
          messages: messages.map((message) => ({
            id: message.id,
            direction: message.direction === "outgoing" ? "outgoing" : "incoming",
            text: message.originalText,
            status: message.status,
            createdAt: (message.receivedAt ?? message.sentAt ?? message.createdAt).toISOString(),
            translatedText: message.translatedText,
            translatedLanguage: message.translatedLanguage,
            translatedAt: message.translatedAt?.toISOString() ?? null,
            attachments: (relations.attachmentsByMessage.get(message.id) ?? []).map((attachment) => ({
              name: attachment.fileName,
              mimeType: attachment.mimeType,
              size: attachment.size,
              url: `/api/v1/attachments/${encodeURIComponent(attachment.id)}/content`,
            })),
          })),
          ...(!uncertain ? {
            customerCompany,
            aiNote: row.aiNote,
            leadId: linkedLead?.id ?? null,
            credibilityScore: linkedLead?.currentCredibilityScore ?? null,
            maturityScore: linkedLead?.currentMaturityScore ?? null,
            priorityScore: linkedLead?.currentPriorityScore ?? null,
            conversionProbability: conversionState === "calibrated"
              ? linkedLead?.conversionProbability ?? null
              : null,
            conversionState,
            conversionEstimate,
            scoreUpdatedAt: linkedLead?.scoreUpdatedAt?.toISOString() ?? null,
            draft,
            ...(linkedIdentity?.contact || context?.contact ? {
              customer: {
                company: customerCompany,
                country: linkedIdentity?.company?.country ?? context?.company?.country ?? "",
                city: linkedIdentity?.company?.city ?? context?.company?.city ?? "",
                contactName: customerName ?? "",
                contactTitle: linkedIdentity?.contact?.title ?? context?.contact?.title ?? "",
                stage: linkedLead?.stage ?? context?.lead?.stage ?? "new",
                scores: context?.lead?.scores ?? {},
              },
            } : {}),
          } : {}),
        })
      }
      if (!category || category === "all_valid") {
        result.push(...await listNonEmailConversations(client, actor, legacyActor))
      }
      const ordered = result.sort((left, right) => right.lastMessageAt.localeCompare(left.lastMessageAt))
      if (typeof actor === "string" || ordered.length === 0) {
        return applyConversationUserStates(ordered, actor, [])
      }
      const states = await client.conversationUserState.findMany({
        where: {
          tenantId: actor.tenantId,
          userId: actor.userId,
          conversationId: { in: ordered.map((conversation) => conversation.id) },
        },
        select: {
          tenantId: true,
          conversationId: true,
          userId: true,
          starred: true,
          readAt: true,
          archivedAt: true,
        },
      })
      return applyConversationUserStates(ordered, actor, states)
    },

    async findLiveConversation(actor, conversationId) {
      const conversations = await this.listLiveConversations(actor, "all_valid")
      return conversations.find((conversation) => conversation.id === conversationId) ?? null
    },

    async countLiveConversations(actor) {
      const tenantId = typeof actor === "string" ? actor : actor.tenantId
      const scopeWhere = await memberConversationWhere(client, actor)
      const rows = await client.conversation.groupBy({
        by: ["salesCategory"],
        where: {
          tenantId,
          channel: "email",
          AND: [
            { OR: [
              { salesCategory: { in: ["customer_buyer", "qualified_prospect", "uncertain"] } },
              { salesCategory: null },
            ] },
            scopeWhere,
          ],
        },
        _count: { _all: true },
      })
      const counts: LiveConversationCounts = {
        all_valid: 0,
        customer_buyer: 0,
        qualified_prospect: 0,
        uncertain: 0,
        unreadCount: 0,
        averageFirstResponseMinutes: null,
      }
      for (const row of rows) {
        const category = visibleSalesCategory(row.salesCategory)
        if (!category) continue
        counts[category] = row._count._all
        counts.all_valid += row._count._all
      }

      const visibleConversations = await client.conversation.findMany({
        where: {
          tenantId,
          OR: [
            {
              channel: "email",
              AND: [
                { OR: [
                  { salesCategory: { in: ["customer_buyer", "qualified_prospect", "uncertain"] } },
                  { salesCategory: null },
                ] },
                scopeWhere,
              ],
            },
            {
              channel: { in: ["linkedin", "whatsapp"] },
              ...nonEmailConversationWhere(actor),
            },
          ],
        },
        select: { id: true },
      })
      const conversationIds = visibleConversations.map((conversation) => conversation.id)
      if (conversationIds.length === 0) return counts

      const [unreadCount, responseMessages] = await Promise.all([
        client.message.count({
          where: {
            tenantId,
            conversationId: { in: conversationIds },
            direction: "incoming",
            readAt: null,
          },
        }),
        // Only the columns used by the historical pairing scan are selected;
        // the direction predicate prevents unrelated message rows entering it.
        client.message.findMany({
          where: {
            tenantId,
            conversationId: { in: conversationIds },
            direction: { in: ["incoming", "outgoing"] },
          },
          orderBy: [{ conversationId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: {
            conversationId: true,
            direction: true,
            createdAt: true,
            receivedAt: true,
            sentAt: true,
          },
        }),
      ])
      counts.unreadCount = unreadCount
      counts.averageFirstResponseMinutes = averageFirstResponseMinutes(responseMessages)
      return counts
    },

    async reclassifyConversation(input) {
      try {
        return await client.$transaction(async (transaction) => {
          const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
          },
          select: {
            id: true,
            emailIngestId: true,
            classificationDecisionId: true,
            salesCategory: true,
            salesCategoryConfidence: true,
            leadId: true,
            customerHandle: true,
            customerName: true,
            customerCompany: true,
          },
        })
        if (!conversation) {
          throw new InboundEmailRepositoryError(
            "conversation_not_found",
            "Conversation was not found in the requested tenant",
          )
        }
        if (
          !conversation.emailIngestId
          || !conversation.classificationDecisionId
          || !SALES_MAIL_CATEGORIES.includes(conversation.salesCategory as SalesMailCategory)
        ) {
          throw new InboundEmailRepositoryError(
            "invalid_state",
            "Conversation does not have a mutable sales-mail classification",
          )
        }
        const latestDecision = await transaction.emailClassificationDecision.findFirst({
          where: {
            tenantId: input.tenantId,
            emailIngestId: conversation.emailIngestId,
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
        if (latestDecision?.id !== conversation.classificationDecisionId) {
          throw new InboundEmailRepositoryError(
            "invalid_state",
            "Conversation classification is no longer the latest decision",
          )
        }
        const ensuredOverride = await ensureEmailClassificationOverride(transaction, {
          tenantId: input.tenantId,
          emailIngestId: conversation.emailIngestId,
          decisionId: conversation.classificationDecisionId,
          idempotencyKey: input.idempotencyKey,
          category: input.salesCategory,
          reason: input.reason,
          actorMemberId: input.actorMemberId,
        })
        const override = ensuredOverride.record
        if (!ensuredOverride.created) {
          return {
            conversationId: conversation.id,
            salesCategory: storedSalesCategory(conversation.salesCategory ?? ""),
            leadId: conversation.leadId,
            classificationConfidence: conversation.salesCategoryConfidence,
            override,
          }
        }
        const accepted = input.salesCategory === "customer_buyer"
          || input.salesCategory === "qualified_prospect"
        if (accepted) {
          await transaction.conversation.updateMany({
            where: {
              tenantId: input.tenantId,
              id: conversation.id,
              emailIngestId: conversation.emailIngestId,
              classificationDecisionId: conversation.classificationDecisionId,
            },
            data: { salesCategory: input.salesCategory },
          })
          const identity = await resolveAcceptedEmailIdentity({
            tenantId: input.tenantId,
            conversationId: conversation.id,
            senderEmail: conversation.customerHandle,
            senderName: conversation.customerName,
            companyHint: conversation.customerCompany,
          }, createPrismaCrmRepository(transaction, { transactionScoped: true }))
          if (identity.status !== "linked") {
            throw new InboundEmailRepositoryError(
              "classification_conflict",
              "Conversation identity could not be resolved safely",
            )
          }
        } else {
          await transaction.message.updateMany({
            where: {
              tenantId: input.tenantId,
              conversationId: conversation.id,
              direction: "incoming",
              status: "draft-suggested",
            },
            data: { status: "received" },
          })
          await transaction.conversation.updateMany({
            where: {
              tenantId: input.tenantId,
              id: conversation.id,
              emailIngestId: conversation.emailIngestId,
              classificationDecisionId: conversation.classificationDecisionId,
            },
            data: {
              salesCategory: input.salesCategory,
              leadId: null,
              leadLinkStatus: "unlinked",
              aiDraft: Prisma.JsonNull,
              aiNote: "",
            },
          })
        }
        const updated = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: conversation.id,
            salesCategory: input.salesCategory,
          },
          select: {
            id: true,
            leadId: true,
            salesCategory: true,
            salesCategoryConfidence: true,
          },
        })
        if (!updated) {
          throw new InboundEmailRepositoryError(
            "classification_conflict",
            "Conversation classification changed concurrently",
          )
        }
        if (accepted && updated.leadId) {
          await enqueueLeadScoreJob(transaction, {
            tenantId: input.tenantId,
            leadId: updated.leadId,
            conversationId: updated.id,
            trigger: "manual_reclassification",
            triggerRef: override.id,
            idempotencyKey: `manual-sales-category/${input.idempotencyKey}`,
            requestedAt: override.createdAt,
          })
        }
        return {
          conversationId: updated.id,
          salesCategory: storedSalesCategory(updated.salesCategory ?? ""),
          leadId: updated.leadId,
          classificationConfidence: updated.salesCategoryConfidence,
          override,
        }
        })
      } catch (error) {
        if (error instanceof EmailIdentityRollbackError) {
          throw new InboundEmailRepositoryError(
            "classification_conflict",
            "Conversation identity changed concurrently",
          )
        }
        throw error
      }
    },

    async updateConversationUserState(actor, conversationId, patch) {
      const scopeWhere = await memberConversationWhere(client, actor)
      return client.$transaction(async (transaction) => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: actor.tenantId,
            id: conversationId,
            AND: [scopeWhere],
          },
          select: { id: true },
        })
        if (!conversation) return null
        const changedAt = new Date()
        const state = await transaction.conversationUserState.upsert({
          where: {
            conversationId_userId: {
              conversationId: conversation.id,
              userId: actor.userId,
            },
          },
          create: {
            tenantId: actor.tenantId,
            conversationId: conversation.id,
            userId: actor.userId,
            starred: patch.starred ?? false,
            readAt: patch.read ? changedAt : null,
            archivedAt: patch.archived ? changedAt : null,
          },
          update: {
            ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
            ...(patch.read !== undefined ? { readAt: patch.read ? changedAt : null } : {}),
            ...(patch.archived !== undefined ? { archivedAt: patch.archived ? changedAt : null } : {}),
          },
          select: { starred: true, readAt: true, archivedAt: true },
        })
        return {
          starred: state.starred,
          read: state.readAt !== null,
          archived: state.archivedAt !== null,
        }
      })
    },

    async findMessageForTranslation(actor, conversationId, messageId) {
      const scopeWhere = await memberConversationWhere(client, actor)
      const conversation = await client.conversation.findFirst({
        where: { tenantId: actor.tenantId, id: conversationId, AND: [scopeWhere] },
        select: { id: true },
      })
      if (!conversation) return null
      return client.message.findFirst({
        where: { tenantId: actor.tenantId, conversationId: conversation.id, id: messageId },
        select: {
          id: true,
          originalText: true,
          translatedText: true,
          translatedLanguage: true,
          translationSourceHash: true,
          translatedAt: true,
        },
      })
    },

    async saveMessageTranslation(input) {
      const scopeWhere = await memberConversationWhere(client, input.actor)
      return client.$transaction(async (transaction) => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.actor.tenantId,
            id: input.conversationId,
            AND: [scopeWhere],
          },
          select: { id: true },
        })
        if (!conversation) return null
        const updated = await transaction.message.updateMany({
          where: {
            tenantId: input.actor.tenantId,
            conversationId: conversation.id,
            id: input.messageId,
            originalText: input.originalText,
          },
          data: {
            translatedText: input.translatedText,
            translatedLanguage: input.translatedLanguage,
            translationSourceHash: input.translationSourceHash,
            translatedAt: input.translatedAt,
          },
        })
        if (updated.count !== 1) return null
        return transaction.message.findFirst({
          where: {
            tenantId: input.actor.tenantId,
            conversationId: conversation.id,
            id: input.messageId,
          },
          select: {
            id: true,
            originalText: true,
            translatedText: true,
            translatedLanguage: true,
            translationSourceHash: true,
            translatedAt: true,
          },
        })
      })
    },
  }
}
