import { Prisma } from "@prisma/client"

import {
  emailRestoreOverrideId,
} from "../email/email-classification-repository"
import {
  EmailIdentityRollbackError,
  normalizeIdentityEmail,
  resolveAcceptedEmailIdentity,
  validateRollbackAmbiguity,
  type EmailIdentityResolution,
} from "../crm/email-identity-resolution"
import { createPrismaCrmRepository } from "../crm/crm-prisma-repository"
import { InboundEmailRepositoryError, type InboundEmailRepository } from "./repository-contracts"
import {
  campaignRecipientLink,
  findInboundConversation,
  hasCampaignRecipientLink,
  hasVerifiedOutboundParent,
} from "./conversation-queries"
import {
  classificationFields,
  domainCompany,
  expireUnrecoverableRestores,
  inboundThreadId,
  maxMailboxUid,
  normalizedEmailDomain,
  preview,
  storedSalesCategory,
  stringArray,
  uniqueSortedUids,
  type RepositoryDeps,
  type StoredInboundClassification,
} from "./repository-internals"

/**
 * Sync-state bookkeeping, classification intake (findProcessed /
 * findPendingUncertain / cleanupExpiredFiltered / context loaders), and
 * message persistence. Split out of the single `createPrismaInboundEmailRepository`
 * object literal; behavior is unchanged, closure variables become `deps` fields.
 */
export function createSyncMethods(deps: RepositoryDeps): Pick<
  InboundEmailRepository,
  | "listSyncableAccounts"
  | "markChannelAccountError"
  | "getSyncState"
  | "saveSyncState"
  | "commitSyncProgress"
  | "findProcessed"
  | "findPendingUncertain"
  | "cleanupExpiredFiltered"
  | "findConversationForInbound"
  | "loadSalesEmailClassificationContext"
  | "loadAcceptedSalesEmailContext"
  | "persistInboundMessage"
> {
  const { client, classifications, maxCleanupBatchesPerRun } = deps
  return {
    async listSyncableAccounts(tenantId) {
      const rows = await client.channelAccount.findMany({
        where: {
          tenantId,
          replySyncEnabled: true,
          status: { in: ["connected", "warming"] },
          imapHost: { not: null },
        },
        orderBy: { updatedAt: "desc" },
      })
      return rows
    },
    async markChannelAccountError(tenantId, accountId, errorCode) {
      await client.channelAccount.updateMany({
        where: { tenantId, id: accountId },
        data: { status: "error", lastError: errorCode },
      })
    },

    async getSyncState(tenantId, channelAccountId, mailboxName) {
      const row = await client.emailSyncState.findFirst({
        where: { tenantId, channelAccountId, mailboxName },
      })
      if (!row) return null
      return {
        tenantId: row.tenantId,
        channelAccountId: row.channelAccountId,
        mailboxName: "INBOX",
        uidValidity: row.uidValidity,
        highestUid: row.highestUid,
        retryUids: stringArray(row.retryUids),
        lastSuccessAt: row.lastSuccessAt,
        lastError: row.lastError,
        updatedAt: row.updatedAt,
      }
    },

    async saveSyncState(state) {
      const updated = await client.emailSyncState.updateMany({
        where: {
          tenantId: state.tenantId,
          channelAccountId: state.channelAccountId,
          mailboxName: state.mailboxName,
        },
        data: {
          uidValidity: state.uidValidity,
          highestUid: state.highestUid,
          retryUids: state.retryUids,
          lastSuccessAt: state.lastSuccessAt,
          lastError: state.lastError,
        },
      })
      if (updated.count === 1) return
      try {
        await client.emailSyncState.create({
          data: {
            tenantId: state.tenantId,
            channelAccountId: state.channelAccountId,
            mailboxName: state.mailboxName,
            uidValidity: state.uidValidity,
            highestUid: state.highestUid,
            retryUids: state.retryUids,
            lastSuccessAt: state.lastSuccessAt,
            lastError: state.lastError,
          },
        })
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const retried = await client.emailSyncState.updateMany({
            where: {
              tenantId: state.tenantId,
              channelAccountId: state.channelAccountId,
              mailboxName: state.mailboxName,
            },
            data: {
              uidValidity: state.uidValidity,
              highestUid: state.highestUid,
              retryUids: state.retryUids,
              lastSuccessAt: state.lastSuccessAt,
              lastError: state.lastError,
            },
          })
          if (retried.count === 1) return
          throw new InboundEmailRepositoryError(
            "invalid_state",
            `Email sync state already exists for ${state.channelAccountId}/${state.mailboxName} under another tenant`,
          )
        }
        throw error
      }
    },

    async commitSyncProgress(input) {
      if (!input.observedState) {
        const current = await client.emailSyncState.findFirst({
          where: {
            tenantId: input.tenantId,
            channelAccountId: input.channelAccountId,
            mailboxName: input.mailboxName,
          },
          select: { id: true },
        })
        if (current) return { status: "stale" }
        try {
          await client.emailSyncState.create({
            data: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.mailboxName,
              uidValidity: input.uidValidity,
              highestUid: input.highestUid,
              retryUids: uniqueSortedUids(input.failedUids),
              lastSuccessAt: input.lastSuccessAt,
              lastError: input.lastError,
            },
          })
          return { status: "committed" }
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            return { status: "stale" }
          }
          throw error
        }
      }

      if (input.uidValidity !== input.observedState.uidValidity) {
        const committed = await client.$transaction(async (transaction) => {
          const reset = await transaction.emailSyncState.updateMany({
            where: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.mailboxName,
              uidValidity: input.observedState!.uidValidity,
              updatedAt: input.observedState!.updatedAt,
            },
            data: {
              uidValidity: input.uidValidity,
              highestUid: input.highestUid,
              retryUids: uniqueSortedUids(input.failedUids),
              lastSuccessAt: input.lastSuccessAt,
              lastError: input.lastError,
            },
          })
          if (reset.count !== 1) return false
          await expireUnrecoverableRestores(
            transaction,
            input,
            input.observedState!.uidValidity,
          )
          return true
        })
        return { status: committed ? "committed" : "stale" }
      }

      for (let attempt = 0; attempt < 12; attempt += 1) {
        const current = await client.emailSyncState.findFirst({
          where: {
            tenantId: input.tenantId,
            channelAccountId: input.channelAccountId,
            mailboxName: input.mailboxName,
          },
        })
        if (
          !current
          || current.tenantId !== input.tenantId
          || current.uidValidity !== input.observedState.uidValidity
        ) return { status: "stale" }
        const completedRetries = new Set([
          ...input.successfulRetryUids,
          ...(input.unrecoverableRetryUids ?? []),
        ])
        const retryUids = uniqueSortedUids([
          ...stringArray(current.retryUids).filter((uid) => !completedRetries.has(uid)),
          ...input.failedUids,
        ])
        const highestUid = maxMailboxUid(current.highestUid, input.highestUid)
        const committed = await client.$transaction(async (transaction) => {
          const updated = await transaction.emailSyncState.updateMany({
            where: {
              id: current.id,
              tenantId: input.tenantId,
              updatedAt: current.updatedAt,
              uidValidity: current.uidValidity,
            },
            data: {
              tenantId: input.tenantId,
              uidValidity: input.uidValidity,
              highestUid,
              retryUids,
              lastSuccessAt: input.lastSuccessAt,
              lastError: input.lastError,
            },
          })
          if (updated.count !== 1) return false
          await expireUnrecoverableRestores(transaction, input, input.uidValidity)
          return true
        })
        if (committed) return { status: "committed" }
      }
      return { status: "stale" }
    },

    async findProcessed(identity) {
      const ingest = await client.emailIngest.findFirst({
        where: {
          tenantId: identity.tenantId,
          channelAccountId: identity.channelAccountId,
          uidValidity: identity.uidValidity,
          mailboxUid: identity.uid,
        },
        select: {
          sourceState: true,
          decisions: { select: { route: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
        },
      })
      if (ingest?.sourceState === "expired"
        || (ingest?.sourceState !== "restore_pending" && ingest?.decisions[0]?.route === "excluded")) return true

      const row = await client.message.findFirst({
        where: {
          tenantId: identity.tenantId,
          channelAccountId: identity.channelAccountId,
          OR: [
            {
              mailboxName: identity.mailboxName,
              uidValidity: identity.uidValidity,
              mailboxUid: identity.uid,
            },
            ...(identity.rfcMessageId ? [{ rfcMessageId: identity.rfcMessageId }] : []),
          ],
        },
        select: { id: true },
      })
      return Boolean(row)
    },

    async findPendingUncertain(identity) {
      const ingest = await client.emailIngest.findFirst({
        where: {
          tenantId: identity.tenantId,
          channelAccountId: identity.channelAccountId,
          uidValidity: identity.uidValidity,
          mailboxUid: identity.uid,
        },
        include: {
          decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
          overrides: {
            where: { category: "uncertain" },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          },
        },
      })
      if (!ingest) return null
      const decision = ingest.decisions[0]
      if (!decision) return null
      const expectedOverrideId = emailRestoreOverrideId(identity.tenantId, ingest.id, decision.id)
      const override = ingest.overrides.find((item) => item.id === expectedOverrideId
        && item.decisionId === decision.id && item.reason === "filtered_mail_restore")
      if (ingest.sourceState === "restore_pending" && override) {
        return { emailIngestId: ingest.id, decisionId: decision.id, overrideId: override.id }
      }
      return decision.route === "uncertain"
        ? { emailIngestId: ingest.id, decisionId: decision.id }
        : null
    },

    async cleanupExpiredFiltered(tenantId) {
      let total = 0
      for (let batchNumber = 0; batchNumber < maxCleanupBatchesPerRun; batchNumber += 1) {
        const batch = await classifications.cleanupExpiredFiltered({ tenantId, limit: 100 })
        total += batch.deleted
        if (batch.deleted < 100) return total
      }
      return total
    },

    async findConversationForInbound(tenantId, channelAccountIdOrMessage, maybeMessage) {
      const message = typeof channelAccountIdOrMessage === "string" ? maybeMessage : channelAccountIdOrMessage
      if (!message) return null
      const channelAccountId = typeof channelAccountIdOrMessage === "string" ? channelAccountIdOrMessage : undefined
      return findInboundConversation(client, tenantId, message, channelAccountId)
    },

    async loadSalesEmailClassificationContext(tenantId, message) {
      const [matchedConversation, verifiedOutboundParent, accounts, exactContacts] = await Promise.all([
        findInboundConversation(client, tenantId, message),
        hasVerifiedOutboundParent(client, tenantId, message),
        client.channelAccount.findMany({
          where: { tenantId },
          select: { email: true },
        }),
        createPrismaCrmRepository(client).findExactEmailContacts({
          tenantId,
          normalizedEmail: normalizeIdentityEmail(message.fromAddress),
        }),
      ])
      const conversation = matchedConversation
        ? await client.conversation.findFirst({
            where: { tenantId, id: matchedConversation.id, channel: "email" },
            select: {
              id: true,
              campaignId: true,
              leadId: true,
              salesCategory: true,
              leadLinkStatus: true,
            },
          })
        : null
      const safeExactContact = exactContacts.length === 1 && !exactContacts[0].identityConflict
      const trustedConversationLead = conversation?.leadId
        && conversation.leadLinkStatus === "linked"
        && (
          conversation.salesCategory === "customer_buyer"
          || conversation.salesCategory === "qualified_prospect"
        )
        ? await client.lead.findFirst({
            where: { tenantId, id: conversation.leadId },
            select: { id: true },
          })
        : null
      const conversationCampaignLink = conversation?.campaignId && conversation.leadId
        ? await campaignRecipientLink(
            client,
            tenantId,
            conversation.campaignId,
            [conversation.leadId],
          )
        : null
      const headerCampaignLink = !conversationCampaignLink && message.classificationMetadata.headers.campaignId
        ? await hasCampaignRecipientLink(
            client,
            tenantId,
            message.classificationMetadata.headers.campaignId,
            exactContacts,
          )
        : null
      const activeCampaignLink = conversationCampaignLink ?? headerCampaignLink
      const hasCampaignMatch = Boolean(activeCampaignLink)
      const linkage = {
        ...(safeExactContact ? { hasContactMatch: true } : {}),
        ...(trustedConversationLead || verifiedOutboundParent ? { hasThreadMatch: true } : {}),
        ...(hasCampaignMatch ? { hasCampaignMatch: true } : {}),
      }
      const internalDomains = [...new Set(accounts.flatMap(({ email }) => {
        const domain = normalizedEmailDomain(email)
        return domain ? [domain] : []
      }))].sort()
      return {
        ...(conversation ? { conversationId: conversation.id } : {}),
        internalDomains,
        linkage,
        ...(conversationCampaignLink ? {
          linkedCampaignSchedule: conversationCampaignLink,
        } : {}),
      }
    },

    async loadAcceptedSalesEmailContext(tenantId, conversationId) {
      const conversation = await client.conversation.findFirst({
        where: { tenantId, id: conversationId, channel: "email" },
        select: {
          leadId: true,
          leadLinkStatus: true,
          salesCategory: true,
          aiDraft: true,
        },
      })
      if (!conversation) return null
      const [latestIncoming, linkedLead] = await Promise.all([
        client.message.findFirst({
          where: {
            tenantId,
            conversationId,
            direction: "incoming",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        }),
        conversation.leadLinkStatus === "linked" && conversation.leadId
          ? client.lead.findFirst({
              where: { tenantId, id: conversation.leadId },
              select: { id: true },
            })
          : null,
      ])
      const acceptedCategory = conversation.salesCategory === "customer_buyer"
        || conversation.salesCategory === "qualified_prospect"
      return {
        leadId: linkedLead?.id ?? null,
        messageId: latestIncoming?.id ?? null,
        draftEligible: Boolean(
          acceptedCategory
          && linkedLead,
        ),
        draftExists: Boolean(
          conversation.aiDraft !== null
          && latestIncoming?.status === "draft-suggested",
        ),
      }
    },

    async persistInboundMessage(input) {
      let persistNewInbound: (
        transaction: Prisma.TransactionClient,
        input: Parameters<InboundEmailRepository["persistInboundMessage"]>[0],
        forcedIdentityResolution?: EmailIdentityResolution,
      ) => Promise<{
        conversationId: string
        inserted: boolean
        identityResolution?: EmailIdentityResolution
      }>
      const persistAttempt = (forcedIdentityResolution?: EmailIdentityResolution) =>
        client.$transaction(async (transaction) => {
          const existing = await transaction.message.findFirst({
            where: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.message.mailboxName,
              uidValidity: input.message.uidValidity,
              mailboxUid: input.message.uid,
            },
            select: { conversationId: true },
          })
          if (existing) {
            if (input.classification?.overrideId) {
              const ingest = await transaction.emailIngest.findFirst({
                where: {
                  id: input.classification.emailIngestId,
                  tenantId: input.tenantId,
                  channelAccountId: input.channelAccountId,
                  mailboxName: input.message.mailboxName,
                  uidValidity: input.message.uidValidity,
                  mailboxUid: input.message.uid,
                  sourceState: "restore_pending",
                },
                include: {
                  decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
                },
              })
              const decision = ingest?.decisions[0]
              const expectedOverrideId = decision
                ? emailRestoreOverrideId(input.tenantId, ingest.id, decision.id)
                : ""
              const override = expectedOverrideId === input.classification.overrideId
                ? await transaction.emailClassificationOverride.findFirst({
                    where: {
                      id: expectedOverrideId,
                      tenantId: input.tenantId,
                      emailIngestId: ingest!.id,
                      decisionId: decision!.id,
                      category: "uncertain",
                      reason: "filtered_mail_restore",
                    },
                  })
                : null
              if (!override || decision?.id !== input.classification.decisionId) {
                throw new Error("Inbound restore classification is invalid")
              }
              const restored = await transaction.conversation.updateMany({
                where: {
                  tenantId: input.tenantId,
                  id: existing.conversationId,
                  emailIngestId: ingest!.id,
                  classificationDecisionId: decision.id,
                },
                data: {
                  salesCategory: "uncertain",
                  salesCategoryConfidence: 0,
                  leadId: null,
                  leadLinkStatus: "unlinked",
                  aiDraft: Prisma.JsonNull,
                  aiNote: "",
                },
              })
              if (restored.count !== 1) {
                throw new Error("Inbound restore conversation linkage is invalid")
              }
              await transaction.emailIngest.update({
                where: { id: ingest!.id },
                data: { sourceState: "available" },
              })
            }
            if (forcedIdentityResolution?.status === "ambiguous") {
              await transaction.conversation.updateMany({
                where: { tenantId: input.tenantId, id: existing.conversationId },
                data: { leadLinkStatus: "ambiguous" },
              })
            }
            return {
              conversationId: existing.conversationId,
              inserted: false,
              ...(forcedIdentityResolution ? { identityResolution: forcedIdentityResolution } : {}),
            }
          }

          return persistNewInbound(transaction, input, forcedIdentityResolution)
        })
      const attemptWithDuplicateRecovery = async (
        forcedIdentityResolution?: EmailIdentityResolution,
      ) => {
        try {
          return await persistAttempt(forcedIdentityResolution)
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error
          const existing = await client.message.findFirst({
            where: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.message.mailboxName,
              uidValidity: input.message.uidValidity,
              mailboxUid: input.message.uid,
            },
            select: { conversationId: true },
          })
          if (!existing) throw error
          if (forcedIdentityResolution?.status === "ambiguous") {
            await client.conversation.updateMany({
              where: { tenantId: input.tenantId, id: existing.conversationId },
              data: { leadLinkStatus: "ambiguous" },
            })
          }
          return {
            conversationId: existing.conversationId,
            inserted: false,
            ...(forcedIdentityResolution ? { identityResolution: forcedIdentityResolution } : {}),
          }
        }
      }
      try {
        persistNewInbound = async (
          transaction: Prisma.TransactionClient,
          input: Parameters<InboundEmailRepository["persistInboundMessage"]>[0],
          forcedIdentityResolution?: EmailIdentityResolution,
        ) => {
          let storedClassification: StoredInboundClassification | undefined
          if (input.classification) {
            const ingest = await transaction.emailIngest.findFirst({
              where: {
                tenantId: input.tenantId,
                id: input.classification.emailIngestId,
                channelAccountId: input.channelAccountId,
                mailboxName: input.message.mailboxName,
                uidValidity: input.message.uidValidity,
                mailboxUid: input.message.uid,
              },
              include: { decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 } },
            })
            const decision = ingest?.decisions[0]
            if (!decision || decision.id !== input.classification.decisionId) {
              throw new Error("Inbound classification is not the current decision for the mailbox message")
            }

            const expectedOverrideId = emailRestoreOverrideId(input.tenantId, input.classification.emailIngestId, decision.id)
            const override = ingest.sourceState === "restore_pending" && input.classification.overrideId === expectedOverrideId
              ? await transaction.emailClassificationOverride.findFirst({
                    where: {
                      id: expectedOverrideId,
                      tenantId: input.tenantId,
                      emailIngestId: input.classification.emailIngestId,
                      decisionId: decision.id,
                      category: "uncertain",
                      reason: "filtered_mail_restore",
                    },
                  })
              : null
            if (override) {
              storedClassification = {
                emailIngestId: input.classification.emailIngestId,
                decisionId: decision.id,
                category: "uncertain",
                confidence: 0,
                route: "uncertain",
                restored: true,
              }
            } else if (decision.route === "excluded") {
              throw new Error("Excluded email cannot create an inbound conversation")
            } else {
              storedClassification = {
                emailIngestId: input.classification.emailIngestId,
                decisionId: decision.id,
                category: storedSalesCategory(decision.category),
                confidence: decision.confidence,
                route: decision.route === "accepted" ? "accepted" : "uncertain",
                restored: false,
              }
              if (decision.route !== "accepted" && decision.route !== "uncertain") {
                throw new Error("Unsupported inbound classification route")
              }
            }
          }

          let conversation
          if (input.conversationId) {
            const owned = await transaction.conversation.findFirst({
              where: { tenantId: input.tenantId, id: input.conversationId },
              select: { id: true, leadId: true, aiDraft: true, aiNote: true },
            })
            if (!owned) throw new Error("Inbound conversation was not found")
            if (storedClassification?.route === "uncertain" && (owned.leadId || owned.aiDraft || owned.aiNote)) {
              throw new Error("Uncertain email cannot enter a lead-bearing or draft-bearing conversation")
            }
            conversation = await transaction.conversation.update({
              where: { id: owned.id },
              data: {
                customerName: input.message.fromName,
                customerHandle: input.message.fromAddress,
                subject: input.message.subject,
                preview: preview(input.message.text),
                status: "open",
                lastMessageAt: input.message.receivedAt,
                ...classificationFields(storedClassification),
              },
            })
          } else {
            conversation = await transaction.conversation.create({
              data: {
                tenantId: input.tenantId,
                channel: "email",
                externalThreadId: inboundThreadId(input.channelAccountId, input.message),
                customerName: input.message.fromName,
                customerCompany: domainCompany(input.message.fromAddress),
                customerHandle: input.message.fromAddress,
                subject: input.message.subject,
                preview: preview(input.message.text),
                status: "open",
                lastMessageAt: input.message.receivedAt,
                ...classificationFields(storedClassification),
              },
            })
          }

          const created = await transaction.message.create({
            data: {
              tenantId: input.tenantId,
              conversationId: conversation.id,
              channelAccountId: input.channelAccountId,
              channel: "email",
              direction: "incoming",
              fromName: input.message.fromName,
              fromHandle: input.message.fromAddress,
              toHandle: input.message.toAddress,
              originalText: input.message.text,
              providerMessageId: input.message.rfcMessageId,
              mailboxName: input.message.mailboxName,
              uidValidity: input.message.uidValidity,
              mailboxUid: input.message.uid,
              rfcMessageId: input.message.rfcMessageId,
              inReplyTo: input.message.inReplyTo,
              references: input.message.references,
              status: "received",
              receivedAt: input.message.receivedAt,
              createdAt: input.message.receivedAt,
            },
          })
          if (input.message.attachments.length) {
            await transaction.attachment.createMany({
              data: input.message.attachments.map((attachment) => ({
                tenantId: input.tenantId,
                messageId: created.id,
                fileName: attachment.fileName,
                mimeType: attachment.mimeType,
                size: attachment.size,
              })),
            })
          }
          if (storedClassification?.restored) {
            await transaction.emailIngest.update({
              where: { id: storedClassification.emailIngestId },
              data: { sourceState: "available" },
            })
          }
          const identityResolution = forcedIdentityResolution ?? (storedClassification?.route === "accepted"
            ? await resolveAcceptedEmailIdentity({
              tenantId: input.tenantId,
              conversationId: conversation.id,
              senderEmail: input.message.fromAddress,
              senderName: input.message.fromName,
            }, createPrismaCrmRepository(transaction, { transactionScoped: true }))
            : undefined)
          if (forcedIdentityResolution?.status === "ambiguous") {
            await transaction.conversation.updateMany({
              where: { tenantId: input.tenantId, id: conversation.id },
              data: { leadLinkStatus: "ambiguous" },
            })
          }
          return {
            conversationId: conversation.id,
            inserted: true,
            ...(identityResolution ? { identityResolution } : {}),
          }
        }
        return await attemptWithDuplicateRecovery()
      } catch (error) {
        if (error instanceof EmailIdentityRollbackError) {
          const resolution = await validateRollbackAmbiguity(
            input.tenantId,
            error.resolution,
            createPrismaCrmRepository(client),
          )
          return attemptWithDuplicateRecovery(resolution)
        }
        throw error
      }
    },
  }
}
