import { describe, expect, it } from "vitest"

import { SALES_MAIL_CLASSIFIER_VERSION, type SalesMailSemanticClassification } from "../ai/sales-mail-ai"
import type { ParsedInboundEmail } from "../inbound-email-message"
import type {
  EmailClassificationDecisionRecord,
  EmailIngestRecord,
  RecordEmailClassificationDecisionInput,
} from "./email-classification-repository"
import { EmailClassificationRepositoryError } from "./email-classification-repository"
import {
  processSalesEmail,
  type AcceptedSalesEmailContext,
  type SalesEmailClassificationContext,
} from "./sales-email-processing"

describe("classify-first sales email processing", () => {
  it("keeps excluded mail as an ingest and decision audit only", async () => {
    const harness = processingHarness({
      message: inboundMessage({
        classificationMetadata: metadata({
          headers: { listId: true, listUnsubscribe: true },
        }),
      }),
      classifier: async () => {
        throw new Error("deterministic mail must bypass the semantic classifier")
      },
    })

    const result = await harness.process()

    expect(result).toMatchObject({
      status: "excluded",
      category: "marketing_newsletter",
    })
    expect(harness.state.decisions).toHaveLength(1)
    expect(harness.state.decisions[0]).toMatchObject({
      category: "marketing_newsletter",
      route: "excluded",
    })
    expect(harness.state.persistedMessages).toEqual([])
    expect(harness.state.scoreJobs.size).toBe(0)
    expect(harness.state.drafts.size).toBe(0)
  })

  it("materializes classifier failure as an uncertain review message without CRM, scoring, or drafting", async () => {
    const harness = processingHarness({
      classifier: async () => {
        throw new Error("provider unavailable")
      },
    })

    const result = await harness.process()

    expect(result).toMatchObject({
      status: "uncertain",
      category: "uncertain",
    })
    expect(harness.state.decisions).toHaveLength(1)
    expect(harness.state.decisions[0]).toMatchObject({
      category: "uncertain",
      route: "uncertain",
      reasonCodes: ["model_unavailable"],
    })
    expect(harness.state.persistedMessages).toHaveLength(1)
    expect(harness.state.acceptedContextsRead).toBe(0)
    expect(harness.state.scoreJobs.size).toBe(0)
    expect(harness.state.drafts.size).toBe(0)
    expect(harness.state.events.indexOf("decision")).toBeLessThan(harness.state.events.indexOf("persist"))
  })

  it("links accepted mail before enqueueing one score job and then making one draft", async () => {
    const harness = processingHarness({
      classifier: async () => semanticClassification(),
      acceptedContext: {
        leadId: "lead-1",
        messageId: "message-1",
        draftEligible: true,
        draftExists: false,
      },
    })

    const first = await harness.process()
    const retry = await harness.process()

    expect(first).toMatchObject({
      status: "accepted",
      category: "qualified_prospect",
      conversationId: "conversation-1",
      leadId: "lead-1",
      draftEligible: true,
    })
    expect(retry).toMatchObject({ status: "duplicate" })
    expect(harness.state.classifierCalls).toBe(1)
    expect(harness.state.decisions).toHaveLength(1)
    expect(harness.state.persistedMessages).toHaveLength(1)
    expect(harness.state.scoreJobs.size).toBe(1)
    expect(harness.state.drafts).toEqual(new Set(["conversation-1"]))

    const firstDecision = harness.state.events.indexOf("decision")
    const firstPersist = harness.state.events.indexOf("persist")
    const firstScore = harness.state.events.indexOf("score")
    const firstDraft = harness.state.events.indexOf("draft")
    expect(firstDecision).toBeLessThan(firstPersist)
    expect(firstPersist).toBeLessThan(firstScore)
    expect(firstScore).toBeLessThan(firstDraft)
  })

  it("uses the first durable decision when concurrent classifiers disagree", async () => {
    let classifierCalls = 0
    let releaseClassifiers: (() => void) | undefined
    const classifiersReady = new Promise<void>((resolve) => {
      releaseClassifiers = resolve
    })
    const harness = processingHarness({
      classifier: async () => {
        classifierCalls += 1
        const call = classifierCalls
        if (classifierCalls === 2) releaseClassifiers?.()
        await classifiersReady
        return semanticClassification(
          call === 1 ? "qualified_prospect" : "customer_buyer",
        )
      },
      acceptedContext: {
        leadId: "lead-1",
        messageId: "message-1",
        draftEligible: true,
        draftExists: false,
      },
    })

    const results = await Promise.all([harness.process(), harness.process()])

    expect(results.map((result) => result.status).sort()).toEqual([
      "accepted",
      "duplicate",
    ])
    expect(harness.state.classifierCalls).toBe(2)
    expect(harness.state.decisions).toHaveLength(1)
    expect(harness.state.persistedMessages).toHaveLength(1)
    expect(harness.state.scoreJobs.size).toBe(1)
    expect(harness.state.drafts).toEqual(new Set(["conversation-1"]))
  })

  it("restores the exact UID as uncertain without reclassification or a draft", async () => {
    const harness = processingHarness({
      pendingUncertain: {
        emailIngestId: "ingest-restored",
        decisionId: "decision-excluded",
        overrideId: "override-restored",
      },
      classifier: async () => {
        throw new Error("restore must not be reclassified")
      },
    })

    const first = await harness.process()
    const retry = await harness.process()

    expect(first).toMatchObject({ status: "uncertain", category: "uncertain" })
    expect(retry).toMatchObject({ status: "duplicate" })
    expect(harness.state.persistInputs[0]?.classification).toEqual({
      emailIngestId: "ingest-restored",
      decisionId: "decision-excluded",
      overrideId: "override-restored",
    })
    expect(harness.state.classifierCalls).toBe(0)
    expect(harness.state.decisions).toEqual([])
    expect(harness.state.scoreJobs.size).toBe(0)
    expect(harness.state.drafts.size).toBe(0)
  })

  it("limits out-of-office handling to an already-linked campaign schedule", async () => {
    const linked = processingHarness({
      message: inboundMessage({
        subject: "Automatic reply: out of office",
        classificationMetadata: metadata({
          subject: "Automatic reply: out of office",
          normalizedSubject: "automatic reply: out of office",
          headers: { autoSubmitted: "auto-replied" },
        }),
      }),
      classificationContext: {
        internalDomains: [],
        linkage: { hasCampaignMatch: true },
        linkedCampaignSchedule: { campaignId: "campaign-1", leadId: "lead-1" },
      },
    })
    const unlinked = processingHarness({
      message: inboundMessage({
        uid: "43",
        subject: "Automatic reply: out of office",
        classificationMetadata: metadata({
          subject: "Automatic reply: out of office",
          normalizedSubject: "automatic reply: out of office",
          headers: { autoSubmitted: "auto-replied" },
        }),
      }),
    })

    await linked.process()
    await unlinked.process()

    expect(linked.state.outOfOfficeSchedules).toEqual([{
      campaignId: "campaign-1",
      leadId: "lead-1",
    }])
    expect(unlinked.state.outOfOfficeSchedules).toEqual([])
    expect(linked.state.persistedMessages).toEqual([])
    expect(unlinked.state.persistedMessages).toEqual([])
  })
})

function processingHarness(options: {
  message?: ParsedInboundEmail
  classifier?: () => Promise<SalesMailSemanticClassification | null>
  classificationContext?: SalesEmailClassificationContext
  acceptedContext?: AcceptedSalesEmailContext
  pendingUncertain?: {
    emailIngestId: string
    decisionId: string
    overrideId?: string
  }
} = {}) {
  const message = options.message ?? inboundMessage()
  const ingest = ingestRecord(message)
  let latestDecision: EmailClassificationDecisionRecord | null = null
  let persisted = false
  const state = {
    events: [] as string[],
    decisions: [] as EmailClassificationDecisionRecord[],
    persistedMessages: [] as ParsedInboundEmail[],
    persistInputs: [] as Array<{
      classification?: {
        emailIngestId: string
        decisionId: string
        overrideId?: string
      }
    }>,
    scoreJobs: new Map<string, { leadId: string; conversationId?: string }>(),
    drafts: new Set<string>(),
    outOfOfficeSchedules: [] as Array<{ campaignId: string; leadId: string }>,
    classifierCalls: 0,
    acceptedContextsRead: 0,
  }

  const classifications = {
    async findLatestDecision() {
      return latestDecision ? { ingest, decision: latestDecision } : null
    },
    async reserveIngest() {
      state.events.push("reserve")
      return { ingest, reserved: !latestDecision }
    },
    async recordDecision(input: RecordEmailClassificationDecisionInput) {
      state.events.push("decision")
      if (latestDecision) {
        if (latestDecision.category !== input.category) {
          throw new EmailClassificationRepositoryError(
            "idempotency_conflict",
            "A concurrent classifier stored a different decision",
          )
        }
        return latestDecision
      }
      const decision: EmailClassificationDecisionRecord = {
        id: "decision-1",
        tenantId: input.tenantId,
        emailIngestId: input.emailIngestId,
        category: input.category,
        confidence: input.confidence,
        route: input.route,
        reasonCodes: [...input.reasonCodes],
        evidenceReferences: [...input.evidenceReferences],
        ruleVersion: input.ruleVersion,
        classifierVersion: input.classifierVersion,
        modelVersion: input.modelVersion,
        createdAt: new Date("2026-07-31T00:00:00.000Z"),
      }
      latestDecision = decision
      state.decisions.push(decision)
      return decision
    },
  }

  const repository = {
    async findProcessed() {
      return persisted || latestDecision?.route === "excluded"
    },
    async findPendingUncertain() {
      return options.pendingUncertain ?? (latestDecision?.route === "uncertain"
        ? { emailIngestId: ingest.id, decisionId: latestDecision.id }
        : null)
    },
    async findConversationForInbound() {
      return options.classificationContext?.conversationId
        ? { id: options.classificationContext.conversationId }
        : null
    },
    async loadSalesEmailClassificationContext() {
      return options.classificationContext ?? {
        internalDomains: [],
        linkage: {},
      }
    },
    async persistInboundMessage(input: {
      message: ParsedInboundEmail
      classification?: {
        emailIngestId: string
        decisionId: string
        overrideId?: string
      }
    }) {
      state.events.push("persist")
      state.persistInputs.push(input)
      if (persisted) return { conversationId: "conversation-1", inserted: false }
      persisted = true
      state.persistedMessages.push(input.message)
      return { conversationId: "conversation-1", inserted: true }
    },
    async loadAcceptedSalesEmailContext() {
      state.acceptedContextsRead += 1
      return options.acceptedContext ?? {
        leadId: null,
        messageId: "message-1",
        draftEligible: false,
        draftExists: false,
      }
    },
  }

  return {
    state,
    process: () => processSalesEmail({
      tenantId: "default",
      channelAccountId: "account-1",
      message,
      repository,
      classifications,
      scores: {
        async enqueue(input) {
          state.events.push("score")
          state.scoreJobs.set(input.idempotencyKey, {
            leadId: input.leadId,
            conversationId: input.conversationId,
          })
        },
      },
      classifier: async () => {
        state.classifierCalls += 1
        return options.classifier ? options.classifier() : null
      },
      draft: async ({ conversationId }) => {
        state.events.push("draft")
        state.drafts.add(conversationId)
      },
      outOfOffice: async ({ campaignId, leadId }) => {
        state.outOfOfficeSchedules.push({ campaignId, leadId })
      },
      modelVersion: "gpt-test",
      now: () => new Date("2026-07-31T00:00:00.000Z"),
    }),
  }
}

function inboundMessage(overrides: Partial<ParsedInboundEmail> = {}): ParsedInboundEmail {
  const subject = overrides.subject ?? "Need pricing and MOQ"
  return {
    uid: "42",
    uidValidity: "9001",
    mailboxName: "INBOX",
    rfcMessageId: "<buyer-42@example.com>",
    inReplyTo: "",
    references: [],
    fromName: "Buyer",
    fromAddress: "buyer@example.com",
    toAddress: "sales@szyqai.com",
    subject,
    normalizedSubject: subject.toLowerCase(),
    classificationMetadata: metadata({
      subject,
      normalizedSubject: subject.toLowerCase(),
    }),
    text: "Please quote 1,000 units and share your MOQ.",
    receivedAt: new Date("2026-07-31T00:00:00.000Z"),
    attachments: [{ fileName: "drawing.pdf", mimeType: "application/pdf", size: 1024 }],
    ...overrides,
  }
}

function metadata(
  overrides: Partial<ParsedInboundEmail["classificationMetadata"]> = {},
): ParsedInboundEmail["classificationMetadata"] {
  return {
    senderAddress: "buyer@example.com",
    subject: "Need pricing and MOQ",
    normalizedSubject: "need pricing and moq",
    rfcMessageId: "<buyer-42@example.com>",
    inReplyTo: "",
    references: [],
    headers: {},
    ...overrides,
  }
}

function semanticClassification(
  category: "customer_buyer" | "qualified_prospect" = "qualified_prospect",
): SalesMailSemanticClassification {
  return {
    category,
    confidence: 0.9,
    reasons: ["The sender requests commercial terms."],
    language: "English",
    buyingSignals: ["quantity", "MOQ"],
    automationSignals: [],
    classifierVersion: SALES_MAIL_CLASSIFIER_VERSION,
    citedEvidenceIds: ["subject", "message-body"],
  }
}

function ingestRecord(message: ParsedInboundEmail): EmailIngestRecord {
  return {
    id: "ingest-1",
    tenantId: "default",
    channelAccountId: "account-1",
    mailboxName: "INBOX",
    uidValidity: message.uidValidity,
    uid: message.uid,
    senderAddress: message.fromAddress,
    senderName: message.fromName,
    subject: message.subject,
    receivedAt: message.receivedAt,
    retentionExpiresAt: new Date("2026-08-30T00:00:00.000Z"),
    sourceState: "available",
    createdAt: new Date("2026-07-31T00:00:00.000Z"),
  }
}
