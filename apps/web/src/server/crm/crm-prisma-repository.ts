import { createHash } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"

import type {
  CreatedIdentity,
  EmailIdentityResolutionRepository,
  IdentityCreationConflict,
  PossibleIdentityMatch,
} from "./email-identity-resolution"
import {
  IdentityMutationConflictError,
  normalizeIdentityDomain,
  normalizeIdentityEmail,
} from "./email-identity-resolution"
import {
  CrmRepositoryError,
  type CrmActionRepository,
  type Customer360Dto,
  type QuoteTaskDto,
  type WorkspaceMemberDto,
} from "./crm-api"
import {
  createPrismaLeadScoreRepository,
  enqueueLeadScoreJob,
} from "./lead-score-prisma-repository"

type CrmPrismaClient = PrismaClient | Prisma.TransactionClient
const CUSTOMER_360_CONVERSATION_LIMIT = 50
const CUSTOMER_360_MESSAGE_LIMIT = 500
const CUSTOMER_360_ATTACHMENT_LIMIT = 500

export function createPrismaCrmActionRepository(client: PrismaClient): CrmActionRepository {
  return {
    async customer360(tenantId, leadId) {
      const lead = await client.lead.findFirst({
        where: { tenantId, id: leadId },
        include: {
          owner: true,
          currentScoreSnapshot: true,
        },
      })
      if (!lead) throw new CrmRepositoryError("not_found", "Lead not found")

      const [company, contact, scoreHistory, semanticAnalyses, conversationWindow, quoteTasks,
        assignments, stageHistory, verificationHistory, touches] = await Promise.all([
        client.company.findFirst({ where: { tenantId, id: lead.companyId } }),
        lead.contactId
          ? client.contact.findFirst({ where: { tenantId, id: lead.contactId, companyId: lead.companyId } })
          : Promise.resolve(null),
        client.leadScoreSnapshot.findMany({
          where: { tenantId, leadId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        client.leadSemanticAnalysis.findMany({
          where: { tenantId, leadId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        client.conversation.findMany({
          where: {
            tenantId,
            leadId,
            OR: [
              { salesCategory: null },
              { salesCategory: { in: ["customer_buyer", "qualified_prospect"] } },
            ],
          },
          orderBy: [{ lastMessageAt: "desc" }, { id: "asc" }],
          take: CUSTOMER_360_CONVERSATION_LIMIT + 1,
        }),
        client.quoteTask.findMany({
          where: { tenantId, leadId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        client.assignmentHistory.findMany({
          where: { tenantId, leadId },
          include: { assigneeMember: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        client.leadStageHistory.findMany({
          where: { tenantId, leadId },
          orderBy: [{ changedAt: "desc" }, { id: "desc" }],
        }),
        client.verificationResult.findMany({
          where: { tenantId, leadId },
          orderBy: [{ capturedAt: "desc" }, { id: "desc" }],
        }),
        client.interactionEvent.findMany({
          where: { tenantId, leadId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, channel: true, type: true, createdAt: true },
        }),
      ])
      if (!company) throw new CrmRepositoryError("conflict", "Lead company is outside tenant")
      if (lead.contactId && !contact) {
        throw new CrmRepositoryError("conflict", "Lead contact is outside tenant or company")
      }
      if (lead.owner && lead.owner.tenantId !== tenantId) {
        throw new CrmRepositoryError("conflict", "Lead owner is outside tenant")
      }
      if (assignments.some((assignment) => assignment.assigneeMember.tenantId !== tenantId)) {
        throw new CrmRepositoryError("conflict", "Assignment member is outside tenant")
      }

      const conversations = conversationWindow.slice(0, CUSTOMER_360_CONVERSATION_LIMIT)
      const conversationIds = conversations.map((conversation) => conversation.id)
      const conversationIdSet = new Set(conversationIds)
      const quoteOwnerIds = Array.from(new Set(
        quoteTasks.flatMap((task) => task.ownerMemberId ? [task.ownerMemberId] : []),
      ))
      if (quoteOwnerIds.length) {
        const ownedMembers = await client.workspaceMember.findMany({
          where: { tenantId, id: { in: quoteOwnerIds } },
          select: { id: true },
        })
        if (ownedMembers.length !== quoteOwnerIds.length) {
          throw new CrmRepositoryError("conflict", "Quote owner is outside tenant")
        }
      }
      const messages = conversationIds.length
        ? await client.message.findMany({
            where: { tenantId, conversationId: { in: conversationIds } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: CUSTOMER_360_MESSAGE_LIMIT + 1,
            select: {
              id: true,
              conversationId: true,
              direction: true,
              originalText: true,
              createdAt: true,
            },
          })
        : []
      const visibleMessages = messages.slice(0, CUSTOMER_360_MESSAGE_LIMIT)
      const messageIds = visibleMessages.map((message) => message.id)
      const attachments = messageIds.length
        ? await client.attachment.findMany({
            where: { tenantId, messageId: { in: messageIds } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: CUSTOMER_360_ATTACHMENT_LIMIT + 1,
            select: { messageId: true, fileName: true, mimeType: true, size: true },
          })
        : []
      const visibleAttachments = attachments.slice(0, CUSTOMER_360_ATTACHMENT_LIMIT)
      const previousOwnerIds = Array.from(new Set(
        assignments.flatMap((assignment) =>
          assignment.previousOwnerMemberId ? [assignment.previousOwnerMemberId] : []),
      ))
      const tenantPreviousOwners = previousOwnerIds.length
        ? await client.workspaceMember.findMany({
            where: { tenantId, id: { in: previousOwnerIds } },
            select: { id: true },
          })
        : []
      const tenantPreviousOwnerIds = new Set(tenantPreviousOwners.map((member) => member.id))

      return {
        dataWindow: {
          limits: {
            conversations: CUSTOMER_360_CONVERSATION_LIMIT,
            messages: CUSTOMER_360_MESSAGE_LIMIT,
            attachments: CUSTOMER_360_ATTACHMENT_LIMIT,
          },
          truncated: {
            conversations: conversationWindow.length > CUSTOMER_360_CONVERSATION_LIMIT,
            messages: messages.length > CUSTOMER_360_MESSAGE_LIMIT,
            attachments: attachments.length > CUSTOMER_360_ATTACHMENT_LIMIT,
          },
        },
        lead: {
          id: lead.id,
          stage: lead.stage,
          verificationStatus: lead.verificationStatus,
          owner: lead.owner ? memberDto(lead.owner) : null,
          currentScore: {
            credibility: lead.currentCredibilityScore,
            maturity: lead.currentMaturityScore,
            priority: lead.currentPriorityScore,
            conversionProbability: lead.conversionProbability,
            conversionState: conversionState(lead.conversionState),
            updatedAt: iso(lead.scoreUpdatedAt),
          },
        },
        company: {
          id: company.id,
          name: company.name,
          domain: company.domain,
          website: company.website,
          phone: company.phone,
          address: company.address,
          country: company.country,
          state: company.state,
          city: company.city,
          verificationStatus: company.verificationStatus,
        },
        contact: contact ? {
          id: contact.id,
          fullName: contact.fullName,
          title: contact.title,
          email: contact.email,
          phone: contact.phone,
          verificationStatus: contact.verificationStatus,
        } : null,
        scoreHistory: scoreHistory.map((snapshot) => ({
          id: snapshot.id,
          credibility: snapshot.credibilityScore,
          maturity: snapshot.maturityScore,
          priority: snapshot.priorityScore,
          conversionProbability: snapshot.conversionProbability,
          conversionState: conversionState(snapshot.conversionState),
          trigger: snapshot.trigger,
          evidenceReferences: safeAuditValue(snapshot.evidenceReferences),
          reasons: safeAuditValue(snapshot.reasons),
          warnings: safeAuditValue(snapshot.warnings),
          createdAt: snapshot.createdAt.toISOString(),
        })),
        semanticAnalyses: semanticAnalyses.map((analysis) => ({
          id: analysis.id,
          trigger: analysis.trigger,
          signals: safeAuditValue(analysis.signals),
          evidenceReferences: safeAuditValue(analysis.evidenceReferences),
          warnings: safeAuditValue(analysis.warnings),
          createdAt: analysis.createdAt.toISOString(),
        })),
        conversations: conversations.map((conversation) => ({
          id: conversation.id,
          subject: conversation.subject,
          channel: conversation.channel,
          salesCategory: conversation.salesCategory,
          lastMessageAt: conversation.lastMessageAt.toISOString(),
          messages: visibleMessages
            .filter((message) => message.conversationId === conversation.id)
            .map((message) => ({
              id: message.id,
              direction: message.direction,
              summary: messageSummary(message.originalText),
              createdAt: message.createdAt.toISOString(),
              attachments: visibleAttachments
                .filter((attachment) => attachment.messageId === message.id)
                .map((attachment) => ({
                  name: attachment.fileName,
                  mimeType: attachment.mimeType,
                  size: attachment.size,
                })),
            })),
        })),
        quoteTasks: quoteTasks.map((task) => quoteTaskDto({
          ...task,
          sourceConversationId: task.sourceConversationId
            && conversationIdSet.has(task.sourceConversationId)
            ? task.sourceConversationId
            : null,
        })),
        assignmentHistory: assignments.map((assignment) => ({
          id: assignment.id,
          assignee: memberDto(assignment.assigneeMember),
          previousOwnerMemberId: assignment.previousOwnerMemberId
            && tenantPreviousOwnerIds.has(assignment.previousOwnerMemberId)
            ? assignment.previousOwnerMemberId
            : null,
          reason: assignment.reason,
          createdAt: assignment.createdAt.toISOString(),
        })),
        stageHistory: stageHistory.map((entry) => ({
          id: entry.id,
          fromStage: entry.fromStage,
          toStage: entry.toStage,
          reason: entry.reason,
          changedAt: entry.changedAt.toISOString(),
        })),
        verificationHistory: verificationHistory.map((entry) => ({
          id: entry.id,
          providerId: entry.providerId,
          channel: entry.channel,
          status: entry.status,
          capturedAt: entry.capturedAt.toISOString(),
        })),
        touches: touches.map((touch) => ({
          id: touch.id,
          channel: touch.channel,
          type: touch.type,
          createdAt: touch.createdAt.toISOString(),
        })),
      } satisfies Customer360Dto
    },

    async listWorkspaceMembers(tenantId) {
      const members = await client.workspaceMember.findMany({
        where: { tenantId },
        orderBy: [{ displayName: "asc" }, { email: "asc" }, { id: "asc" }],
      })
      return members.map(memberDto)
    },

    async createWorkspaceMember(input) {
      const email = normalizeIdentityEmail(input.email)
      if (!email) throw new CrmRepositoryError("invalid_request", "Member email is invalid")
      const matchingMembers = (await client.workspaceMember.findMany({
        where: { tenantId: input.tenantId },
        orderBy: { id: "asc" },
      })).filter((member) => normalizeIdentityEmail(member.email) === email)
      if (matchingMembers.length > 1) {
        throw new CrmRepositoryError("conflict", "Multiple members share the normalized email")
      }
      const userId = input.userId ?? null
      if (matchingMembers.length === 1) {
        return reconcileMember(client, matchingMembers[0], input.displayName, input.role, userId)
      }
      try {
        const member = await client.workspaceMember.create({
          data: {
            id: crmStableId("workspace-member", input.tenantId, email),
            tenantId: input.tenantId,
            email,
            displayName: input.displayName,
            role: input.role,
            status: "active",
            userId,
          },
        })
        return memberDto(member)
      } catch (error) {
        if (!isUniqueConflict(error)) throw error
        const raced = await client.workspaceMember.findUnique({
          where: { tenantId_email: { tenantId: input.tenantId, email } },
        })
        if (!raced) throw error
        return reconcileMember(client, raced, input.displayName, input.role, userId)
      }
    },

    async createQuoteTask(input) {
      const id = crmStableId("quote-task", input.tenantId, input.idempotencyKey)
      return client.$transaction(async (transaction) => {
        const lead = await transaction.lead.findFirst({
          where: { tenantId: input.tenantId, id: input.leadId },
          select: { id: true },
        })
        if (!lead) throw new CrmRepositoryError("not_found", "Lead not found")
        const existing = await transaction.quoteTask.findFirst({
          where: { tenantId: input.tenantId, id },
        })
        if (existing) return quoteTaskDto(matchingQuoteTask(existing, input))
        if (input.ownerMemberId) {
          const member = await transaction.workspaceMember.findFirst({
            where: { tenantId: input.tenantId, id: input.ownerMemberId },
            select: { status: true },
          })
          if (!member) throw new CrmRepositoryError("member_not_found", "Member not found")
          if (member.status !== "active") throw new CrmRepositoryError("member_inactive", "Member inactive")
        }
        if (input.sourceConversationId) {
          const conversation = await transaction.conversation.findFirst({
            where: {
              tenantId: input.tenantId,
              id: input.sourceConversationId,
              leadId: input.leadId,
            },
            select: { id: true },
          })
          if (!conversation) {
            throw new CrmRepositoryError("conversation_not_found", "Conversation not found")
          }
        }
        const task = await transaction.quoteTask.create({
          data: {
            id,
            tenantId: input.tenantId,
            leadId: input.leadId,
            ownerMemberId: input.ownerMemberId,
            sourceConversationId: input.sourceConversationId,
            requestedProducts: input.requestedProducts,
            dueAt: input.dueAt,
            notes: input.notes,
            status: "open",
          },
        })
        await enqueueLeadScoreJob(transaction, {
          tenantId: input.tenantId,
          leadId: input.leadId,
          conversationId: input.sourceConversationId ?? undefined,
          trigger: "quote_task_created",
          triggerRef: task.id,
          idempotencyKey: input.idempotencyKey,
          debounceMs: 0,
        })
        return quoteTaskDto(task)
      })
    },

    async assignOwner(input) {
      const historyId = crmStableId("assignment", input.tenantId, input.idempotencyKey)
      return client.$transaction(async (transaction) => {
        const existing = await transaction.assignmentHistory.findFirst({
          where: { tenantId: input.tenantId, id: historyId },
          include: { assigneeMember: true },
        })
        if (existing) {
          if (
            existing.leadId !== input.leadId
            || existing.assigneeMemberId !== input.ownerMemberId
            || existing.reason !== input.reason
          ) throw new CrmRepositoryError("idempotency_conflict", "Assignment key conflict")
          if (existing.assigneeMember.tenantId !== input.tenantId) {
            throw new CrmRepositoryError("conflict", "Assignment member is outside tenant")
          }
          return {
            leadId: input.leadId,
            owner: memberDto(existing.assigneeMember),
            assignmentId: existing.id,
          }
        }
        const member = await transaction.workspaceMember.findFirst({
          where: { tenantId: input.tenantId, id: input.ownerMemberId },
        })
        if (!member) throw new CrmRepositoryError("member_not_found", "Member not found")
        const lead = await transaction.lead.findFirst({
          where: { tenantId: input.tenantId, id: input.leadId },
          select: { id: true, ownerMemberId: true },
        })
        if (!lead) throw new CrmRepositoryError("not_found", "Lead not found")

        if (member.status !== "active") throw new CrmRepositoryError("member_inactive", "Member inactive")
        if (lead.ownerMemberId === input.ownerMemberId) {
          const history = await transaction.assignmentHistory.create({
            data: {
              id: historyId,
              tenantId: input.tenantId,
              leadId: input.leadId,
              assigneeMemberId: input.ownerMemberId,
              previousOwnerMemberId: lead.ownerMemberId,
              reason: input.reason,
            },
          })
          return { leadId: input.leadId, owner: memberDto(member), assignmentId: history.id }
        }
        const updated = await transaction.lead.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.leadId,
            ownerMemberId: lead.ownerMemberId,
          },
          data: { ownerMemberId: input.ownerMemberId },
        })
        if (updated.count !== 1) throw new CrmRepositoryError("conflict", "Owner changed concurrently")
        const history = await transaction.assignmentHistory.create({
          data: {
            id: historyId,
            tenantId: input.tenantId,
            leadId: input.leadId,
            assigneeMemberId: input.ownerMemberId,
            previousOwnerMemberId: lead.ownerMemberId,
            reason: input.reason,
          },
        })
        return { leadId: input.leadId, owner: memberDto(member), assignmentId: history.id }
      })
    },

    async rescore(input) {
      try {
        const job = await createPrismaLeadScoreRepository(client).enqueue({
          tenantId: input.tenantId,
          leadId: input.leadId,
          trigger: "manual_rescore",
          triggerRef: input.actorMemberId ?? "workspace",
          idempotencyKey: input.idempotencyKey,
          debounceMs: 0,
        })
        return { leadId: input.leadId, jobId: job.id, status: job.status }
      } catch (error) {
        if (error instanceof Error && error.message === "Lead was not found in the requested tenant") {
          throw new CrmRepositoryError("not_found", "Lead not found")
        }
        throw error
      }
    },
  }
}

export function createPrismaCrmRepository(
  client: CrmPrismaClient,
  options: { transactionScoped?: boolean } = {},
): EmailIdentityResolutionRepository {
  const transactionScoped = options.transactionScoped ?? false
  let mutationAttempted = false
  const repository: EmailIdentityResolutionRepository = {
    async findPersistedPossibleMatches({ tenantId, possibleMatches }) {
      const companyIds = possibleMatches.flatMap((match) => match.companyId ? [match.companyId] : [])
      const contactIds = possibleMatches.flatMap((match) => match.contactId ? [match.contactId] : [])
      const leadIds = possibleMatches.flatMap((match) => match.leadId ? [match.leadId] : [])
      const [companies, contacts, leads] = await Promise.all([
        client.company.findMany({
          where: { tenantId, id: { in: companyIds } },
          select: { id: true },
        }),
        client.contact.findMany({
          where: { tenantId, id: { in: contactIds } },
          select: { id: true },
        }),
        client.lead.findMany({
          where: { tenantId, id: { in: leadIds } },
          select: { id: true },
        }),
      ])
      const persistedCompanyIds = new Set(companies.map((company) => company.id))
      const persistedContactIds = new Set(contacts.map((contact) => contact.id))
      const persistedLeadIds = new Set(leads.map((lead) => lead.id))
      return possibleMatches.flatMap((match) => {
        const persisted = {
          basis: match.basis,
          ...(match.companyId && persistedCompanyIds.has(match.companyId)
            ? { companyId: match.companyId }
            : {}),
          ...(match.contactId && persistedContactIds.has(match.contactId)
            ? { contactId: match.contactId }
            : {}),
          ...(match.leadId && persistedLeadIds.has(match.leadId)
            ? { leadId: match.leadId }
            : {}),
        }
        return persisted.companyId || persisted.contactId || persisted.leadId ? [persisted] : []
      })
    },

    async findExactEmailContacts({ tenantId, normalizedEmail }) {
      const contacts = (await client.contact.findMany({
        where: { tenantId, email: { not: null } },
        orderBy: { id: "asc" },
        select: { id: true, companyId: true, email: true },
      })).filter((contact) => normalizeIdentityEmail(contact.email ?? "") === normalizedEmail)
      if (!contacts.length) return []

      const [leads, companies] = await Promise.all([
        client.lead.findMany({
          where: {
            tenantId,
            contactId: { in: contacts.map((contact) => contact.id) },
          },
          orderBy: { id: "asc" },
          select: { id: true, contactId: true, companyId: true },
        }),
        client.company.findMany({
          where: {
            tenantId,
            id: { in: Array.from(new Set(contacts.map((contact) => contact.companyId))) },
          },
          select: { id: true },
        }),
      ])
      const ownedCompanyIds = new Set(companies.map((company) => company.id))
      return contacts.map((contact) => ({
        contactId: contact.id,
        companyId: contact.companyId,
        leadIds: leads.filter((lead) => lead.contactId === contact.id).map((lead) => lead.id),
        identityConflict: !ownedCompanyIds.has(contact.companyId)
          || leads.some((lead) => lead.contactId === contact.id && lead.companyId !== contact.companyId),
      }))
    },

    async findLinkedLeads({ tenantId, conversationId }) {
      const conversations = await client.conversation.findMany({
        where: { tenantId, id: conversationId },
        select: { leadId: true, campaignId: true },
      })
      if (conversations.length !== 1) return []
      const conversation = conversations[0]
      const candidateSources = new Map<string, "conversation" | "campaign">()
      if (conversation.leadId) candidateSources.set(conversation.leadId, "conversation")

      if (conversation.campaignId) {
        const [audience, jobs] = await Promise.all([
          client.campaignAudience.findMany({
            where: { tenantId, campaignId: conversation.campaignId },
            select: { leadId: true },
          }),
          client.sendJob.findMany({
            where: { tenantId, campaignId: conversation.campaignId },
            select: { leadId: true },
          }),
        ])
        for (const row of [...audience, ...jobs]) {
          if (!candidateSources.has(row.leadId)) candidateSources.set(row.leadId, "campaign")
        }
      }
      if (!candidateSources.size) return []

      const leads = await client.lead.findMany({
        where: { tenantId, id: { in: Array.from(candidateSources.keys()) } },
        orderBy: { id: "asc" },
        select: { id: true, companyId: true, contactId: true },
      })
      const contactIds = leads.flatMap((lead) => lead.contactId ? [lead.contactId] : [])
      const companyIds = Array.from(new Set(leads.map((lead) => lead.companyId)))
      const [contacts, domains, companies] = await Promise.all([
        contactIds.length
          ? client.contact.findMany({
              where: { tenantId, id: { in: contactIds } },
              select: { id: true, email: true, companyId: true },
            })
          : Promise.resolve([]),
        companyIds.length
          ? client.companyDomain.findMany({
              where: {
                tenantId,
                companyId: { in: companyIds },
                verificationStatus: "verified",
              },
              select: { companyId: true, normalizedDomain: true },
            })
          : Promise.resolve([]),
        companyIds.length
          ? client.company.findMany({
              where: { tenantId, id: { in: companyIds } },
              select: { id: true },
            })
          : Promise.resolve([]),
      ])
      const contactsById = new Map(contacts.map((contact) => [contact.id, contact]))
      const ownedCompanyIds = new Set(companies.map((company) => company.id))
      const matches = leads.map((lead) => ({
        leadId: lead.id,
        contactId: lead.contactId,
        companyId: lead.companyId,
        normalizedContactEmail: lead.contactId
          ? normalizeIdentityEmail(contactsById.get(lead.contactId)?.email ?? "") || null
          : null,
        verifiedDomains: domains
          .filter((domain) => domain.companyId === lead.companyId)
          .map((domain) => normalizeIdentityDomain(domain.normalizedDomain))
          .filter(Boolean),
        source: candidateSources.get(lead.id) ?? "campaign",
        identityConflict: !ownedCompanyIds.has(lead.companyId)
          || Boolean(lead.contactId && contactsById.get(lead.contactId)?.companyId !== lead.companyId),
      }))
      const foundLeadIds = new Set(leads.map((lead) => lead.id))
      for (const [leadId, source] of candidateSources) {
        if (!foundLeadIds.has(leadId)) {
          matches.push({
            leadId,
            contactId: null,
            companyId: "",
            normalizedContactEmail: null,
            verifiedDomains: [],
            source,
            identityConflict: true,
          })
        }
      }
      return matches
    },

    async findCompanyDomainMatches({ tenantId, normalizedDomain }) {
      const rows = await client.companyDomain.findMany({
        where: { tenantId, normalizedDomain },
        orderBy: { companyId: "asc" },
        select: { companyId: true, verificationStatus: true },
      })
      const companies = rows.length
        ? await client.company.findMany({
            where: {
              tenantId,
              id: { in: Array.from(new Set(rows.map((row) => row.companyId))) },
            },
            select: { id: true },
          })
        : []
      const ownedCompanyIds = new Set(companies.map((company) => company.id))
      return rows.map((row) => ({
        companyId: row.companyId,
        verificationStatus: ownedCompanyIds.has(row.companyId)
          ? row.verificationStatus
          : "conflict",
      }))
    },

    async ensureLeadForContact(input) {
      return runIdentityCreation(client, transactionScoped, async (transaction) => {
        const contacts = await transaction.contact.findMany({
          where: {
            tenantId: input.tenantId,
            id: input.contactId,
            companyId: input.companyId,
          },
          select: { id: true },
        })
        if (contacts.length !== 1) throw new Error("CRM Contact was not found in the requested tenant and company")

        const existing = await transaction.lead.findMany({
          where: { tenantId: input.tenantId, contactId: input.contactId },
          orderBy: { id: "asc" },
          select: { id: true, companyId: true, contactId: true },
        })
        if (existing.length > 1) throw new Error("CRM Contact has multiple Leads and requires human review")
        if (existing.length === 1) {
          if (existing[0].companyId !== input.companyId || existing[0].contactId !== input.contactId) {
            throw identityConflict([{
              basis: "exact_email",
              companyId: existing[0].companyId,
              contactId: existing[0].contactId ?? undefined,
              leadId: existing[0].id,
            }])
          }
          return {
            companyId: existing[0].companyId,
            contactId: existing[0].contactId ?? input.contactId,
            leadId: existing[0].id,
          }
        }
        mutationAttempted = true
        return upsertLeadForContact(transaction, input)
      })
    },

    async createContactLeadForCompany(input) {
      return runIdentityCreation(client, transactionScoped, async (transaction) => {
        const companies = await transaction.company.findMany({
          where: { tenantId: input.tenantId, id: input.companyId },
          select: { id: true },
        })
        if (companies.length !== 1) throw new Error("CRM Company was not found in the requested tenant")
        mutationAttempted = true
        const contact = await upsertInboundContact(transaction, {
          tenantId: input.tenantId,
          companyId: input.companyId,
          normalizedEmail: input.normalizedEmail,
          senderName: input.senderName,
        })
        return upsertLeadForContact(transaction, {
          tenantId: input.tenantId,
          companyId: input.companyId,
          contactId: contact.id,
          normalizedEmail: input.normalizedEmail,
        })
      })
    },

    async createUnverifiedIdentity(input) {
      return runIdentityCreation(client, transactionScoped, async (transaction) => {
        mutationAttempted = true
        const companyDedupKey = `inbound-mailbox:${input.normalizedEmail}`
        const companyId = stableId("company", input.tenantId, companyDedupKey)
        const company = await transaction.company.upsert({
          where: {
            tenantId_dedupKey: {
              tenantId: input.tenantId,
              dedupKey: companyDedupKey,
            },
          },
          create: {
            id: companyId,
            tenantId: input.tenantId,
            dedupKey: companyDedupKey,
            name: input.companyHint
              ?? (input.publicMailboxDomain ? input.senderName : input.normalizedDomain),
            normalizedName: normalizeCompanyName(
              input.companyHint
                ?? (input.publicMailboxDomain ? input.normalizedEmail : input.normalizedDomain),
            ),
            domain: input.publicMailboxDomain ? null : input.normalizedDomain,
            verificationStatus: "unverified",
            verificationSource: "inbound_email",
            sourceIds: ["inbound_email"],
          },
          update: {},
          select: { id: true },
        })

        if (!input.publicMailboxDomain) {
          const claim = await transaction.companyDomain.upsert({
            where: {
              tenantId_normalizedDomain: {
                tenantId: input.tenantId,
                normalizedDomain: input.normalizedDomain,
              },
            },
            create: {
              tenantId: input.tenantId,
              companyId: company.id,
              domain: input.normalizedDomain,
              normalizedDomain: input.normalizedDomain,
              verificationStatus: "unverified",
              verificationSource: "inbound_sender_domain",
            },
            update: {},
            select: { companyId: true },
          })
          if (claim.companyId !== company.id) {
            throw identityConflict([{
              basis: "domain_claim",
              companyId: claim.companyId,
            }])
          }
        }

        const contact = await upsertInboundContact(transaction, {
          tenantId: input.tenantId,
          companyId: company.id,
          normalizedEmail: input.normalizedEmail,
          senderName: input.senderName,
        })
        return upsertLeadForContact(transaction, {
          tenantId: input.tenantId,
          companyId: company.id,
          contactId: contact.id,
          normalizedEmail: input.normalizedEmail,
        })
      })
    },

    async linkConversation({ tenantId, conversationId, leadId }) {
      const [conversations, leads] = await Promise.all([
        client.conversation.findMany({
          where: { tenantId, id: conversationId },
          select: { leadId: true },
        }),
        client.lead.findMany({
          where: { tenantId, id: leadId },
          select: { id: true },
        }),
      ])
      if (conversations.length !== 1) throw new Error("Inbound conversation was not found in the requested tenant")
      if (leads.length !== 1) throw new Error("CRM Lead was not found in the requested tenant")
      if (conversations[0].leadId && conversations[0].leadId !== leadId) {
        return {
          status: "conflict",
          existingLeadId: conversations[0].leadId,
          rollbackRequired: transactionScoped && mutationAttempted,
        }
      }
      const updated = await client.conversation.updateMany({
        where: {
          tenantId,
          id: conversationId,
          OR: [{ leadId: null }, { leadId }],
        },
        data: { leadId, leadLinkStatus: "linked" },
      })
      if (updated.count === 1) return { status: "linked" }

      const current = await client.conversation.findMany({
        where: { tenantId, id: conversationId },
        select: { leadId: true },
      })
      const existingLeadId = current.length === 1 ? current[0].leadId : null
      if (existingLeadId && existingLeadId !== leadId) {
        return {
          status: "conflict",
          existingLeadId,
          rollbackRequired: transactionScoped && mutationAttempted,
        }
      }
      throw new Error("Inbound conversation identity could not be linked")
    },

    async markConversationAmbiguous({ tenantId, conversationId }) {
      await client.conversation.updateMany({
        where: { tenantId, id: conversationId },
        data: { leadLinkStatus: "ambiguous" },
      })
    },
  }
  if (!transactionScoped && "$transaction" in client) {
    repository.runResolutionAtomically = (operation) =>
      client.$transaction((transaction) =>
        operation(createPrismaCrmRepository(transaction, { transactionScoped: true })))
  }
  return repository
}

type TransactionClient = Prisma.TransactionClient

function runAtomically<T>(
  client: CrmPrismaClient,
  transactionScoped: boolean,
  operation: (transaction: TransactionClient) => Promise<T>,
): Promise<T> {
  return !transactionScoped && "$transaction" in client
    ? client.$transaction(operation)
    : operation(client)
}

async function runIdentityCreation(
  client: CrmPrismaClient,
  transactionScoped: boolean,
  operation: (transaction: TransactionClient) => Promise<CreatedIdentity>,
): Promise<CreatedIdentity | IdentityCreationConflict> {
  try {
    return await runAtomically(client, transactionScoped, operation)
  } catch (error) {
    if (!(error instanceof IdentityMutationConflictError)) throw error
    if (transactionScoped) throw error
    return { status: "conflict", possibleMatches: error.possibleMatches }
  }
}

async function upsertInboundContact(
  transaction: TransactionClient,
  input: {
    tenantId: string
    companyId: string
    normalizedEmail: string
    senderName: string
  },
) {
  const dedupKey = `inbound-email:${input.normalizedEmail}`
  const contact = await transaction.contact.upsert({
    where: {
      tenantId_dedupKey: {
        tenantId: input.tenantId,
        dedupKey,
      },
    },
    create: {
      id: stableId("contact", input.tenantId, dedupKey),
      tenantId: input.tenantId,
      dedupKey,
      companyId: input.companyId,
      fullName: input.senderName,
      email: input.normalizedEmail,
      verificationStatus: "unknown",
      verificationSource: "inbound_email",
      sourceIds: ["inbound_email"],
    },
    update: {},
    select: { id: true, companyId: true, email: true },
  })
  if (
    contact.companyId !== input.companyId
    || normalizeIdentityEmail(contact.email ?? "") !== input.normalizedEmail
  ) {
    throw identityConflict([{
      basis: "exact_email",
      companyId: contact.companyId,
      contactId: contact.id,
    }])
  }
  return contact
}

async function upsertLeadForContact(
  transaction: TransactionClient,
  input: {
    tenantId: string
    companyId: string
    contactId: string
    normalizedEmail: string
  },
): Promise<CreatedIdentity> {
  const dedupKey = `inbound-contact:${input.contactId}`
  const lead = await transaction.lead.upsert({
    where: {
      tenantId_dedupKey: {
        tenantId: input.tenantId,
        dedupKey,
      },
    },
    create: {
      id: stableId("lead", input.tenantId, dedupKey),
      tenantId: input.tenantId,
      dedupKey,
      companyId: input.companyId,
      contactId: input.contactId,
      stage: "new",
      sourceIds: ["inbound_email"],
      evidenceIds: [],
      scores: {},
      verificationStatus: "unverified",
    },
    update: {},
    select: { id: true, companyId: true, contactId: true },
  })
  if (lead.companyId !== input.companyId || lead.contactId !== input.contactId) {
    throw identityConflict([{
      basis: "exact_email",
      companyId: lead.companyId,
      contactId: lead.contactId ?? undefined,
      leadId: lead.id,
    }])
  }
  return {
    companyId: input.companyId,
    contactId: input.contactId,
    leadId: lead.id,
  }
}

function stableId(kind: string, tenantId: string, key: string): string {
  const digest = createHash("sha256")
    .update("aivoya:crm-identity:v1\0")
    .update(kind)
    .update("\0")
    .update(tenantId)
    .update("\0")
    .update(key)
    .digest("hex")
  return `crm-${kind}-${digest}`
}

function normalizeCompanyName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ")
}

function identityConflict(possibleMatches: PossibleIdentityMatch[]): IdentityMutationConflictError {
  return new IdentityMutationConflictError(possibleMatches)
}

function memberDto(member: {
  id: string
  email: string
  displayName: string
  role: string
  status: string
  createdAt: Date
}): WorkspaceMemberDto {
  if (
    (member.role !== "admin" && member.role !== "member")
    || (member.status !== "active" && member.status !== "inactive")
  ) throw new CrmRepositoryError("conflict", "Workspace member has unsupported state")
  return {
    id: member.id,
    email: member.email,
    displayName: member.displayName,
    role: member.role,
    status: member.status,
    createdAt: member.createdAt.toISOString(),
  }
}

// Idempotent re-provision of an existing member: verifies immutable props match, then
// backfills the canonical userId link if this member had none yet (email-created rows).
async function reconcileMember(
  client: CrmPrismaClient,
  member: {
    id: string
    email: string
    displayName: string
    role: string
    status: string
    createdAt: Date
    userId: string | null
  },
  displayName: string,
  role: string,
  userId: string | null,
): Promise<WorkspaceMemberDto> {
  if (member.displayName !== displayName || member.role !== role) {
    throw new CrmRepositoryError("idempotency_conflict", "Member already exists with different properties")
  }
  if (userId && member.userId !== userId) {
    if (member.userId) {
      throw new CrmRepositoryError("idempotency_conflict", "Member already linked to a different account")
    }
    const updated = await client.workspaceMember.update({
      where: { id: member.id },
      data: { userId },
    })
    return memberDto(updated)
  }
  return memberDto(member)
}

function quoteTaskDto(task: {
  id: string
  leadId: string
  ownerMemberId: string | null
  sourceConversationId: string | null
  status: string
  dueAt: Date | null
  requestedProducts: Prisma.JsonValue
  notes: string
  createdAt: Date
  updatedAt: Date
}): QuoteTaskDto {
  if (!["open", "in_progress", "completed", "cancelled"].includes(task.status)) {
    throw new CrmRepositoryError("conflict", "Quote task has unsupported state")
  }
  const requestedProducts = stringArray(task.requestedProducts)
  return {
    id: task.id,
    leadId: task.leadId,
    ownerMemberId: task.ownerMemberId,
    sourceConversationId: task.sourceConversationId,
    status: task.status as QuoteTaskDto["status"],
    dueAt: iso(task.dueAt),
    requestedProducts,
    notes: task.notes,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  }
}

function matchingQuoteTask(
  task: {
    id: string
    tenantId: string
    leadId: string
    ownerMemberId: string | null
    sourceConversationId: string | null
    status: string
    dueAt: Date | null
    requestedProducts: Prisma.JsonValue
    notes: string
    createdAt: Date
    updatedAt: Date
  },
  input: {
    leadId: string
    ownerMemberId: string | null
    sourceConversationId: string | null
    requestedProducts: string[]
    dueAt: Date | null
    notes: string
  },
) {
  if (
    task.leadId !== input.leadId
    || task.ownerMemberId !== input.ownerMemberId
    || task.sourceConversationId !== input.sourceConversationId
    || task.notes !== input.notes
    || task.dueAt?.getTime() !== input.dueAt?.getTime()
    || JSON.stringify(stringArray(task.requestedProducts)) !== JSON.stringify(input.requestedProducts)
  ) throw new CrmRepositoryError("idempotency_conflict", "Quote task key conflict")
  return task
}

function stringArray(value: Prisma.JsonValue): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new CrmRepositoryError("conflict", "Stored list is invalid")
  }
  return value as string[]
}

function conversionState(value: string): "uncalibrated" | "calibrated" {
  if (value !== "uncalibrated" && value !== "calibrated") {
    throw new CrmRepositoryError("conflict", "Lead conversion state is invalid")
  }
  return value
}

function iso(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

function messageSummary(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 500)
}

const PRIVATE_AUDIT_KEY = /(body|content|credential|secret|token|password|raw|header|storage|providererror|provider_error)/i

function safeAuditValue(value: Prisma.JsonValue | undefined, depth = 0): unknown {
  if (value === undefined) return null
  if (depth > 5) return null
  if (value === null || typeof value === "boolean" || typeof value === "number") return value
  if (typeof value === "string") return value.slice(0, 1_000)
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => safeAuditValue(item, depth + 1))
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !PRIVATE_AUDIT_KEY.test(key))
      .slice(0, 100)
      .map(([key, child]) => [key, safeAuditValue(child, depth + 1)]),
  )
}

function crmStableId(kind: string, tenantId: string, key: string): string {
  const digest = createHash("sha256")
    .update("aivoya:crm-actions:v1\0")
    .update(kind)
    .update("\0")
    .update(tenantId)
    .update("\0")
    .update(key)
    .digest("hex")
  return `crm-${kind}-${digest}`
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}
