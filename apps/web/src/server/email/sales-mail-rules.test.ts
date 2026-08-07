import { describe, expect, it } from "vitest"

import { classifySalesMail, SALES_MAIL_RULE_VERSION } from "./sales-mail-rules"
import type {
  InboundClassificationMetadata,
} from "./sales-mail-types"

describe("sales mail rules", () => {
  it.each([
    ["a delivery failure", metadata({ senderAddress: "mailer-daemon@example.com", headers: { deliveryStatus: "failed" } }), undefined, undefined, "bounce", "bounce_detected", "metadata:headers.deliveryStatus"],
    ["a phishing subject", metadata({ subject: "Urgent: verify your password now" }), undefined, undefined, "spam_phishing", "phishing_language_detected", "metadata:normalizedSubject"],
    ["an out-of-office auto reply", metadata({ subject: "Automatic reply: out of office", headers: { autoSubmitted: "auto-replied" } }), undefined, undefined, "out_of_office", "out_of_office_detected", "metadata:headers.autoSubmitted"],
    ["an internal sender", metadata({ senderAddress: "teammate@aivoya.example" }), ["aivoya.example"], undefined, "personal_internal", "internal_sender_detected", "metadata:senderAddress"],
    ["a linked contact despite newsletter metadata", metadata({ headers: { listId: true } }), undefined, { hasContactMatch: true }, "customer_buyer", "protected_contact_linkage", "linkage:contact"],
    ["a newsletter", metadata({ headers: { listId: true } }), undefined, undefined, "marketing_newsletter", "newsletter_headers_detected", "metadata:headers.listId"],
    ["an automated transactional message", metadata({ headers: { autoSubmitted: "auto-generated" } }), undefined, undefined, "transactional_system", "automated_transaction_detected", "metadata:headers.autoSubmitted"],
    ["a campaign reply despite newsletter metadata", metadata({ inReplyTo: "<campaign-message@example.com>", headers: { listId: true } }), undefined, { hasCampaignMatch: true }, "qualified_prospect", "campaign_reply_detected", "linkage:campaign"],
    ["mail without deterministic evidence", metadata(), undefined, undefined, "uncertain", "semantic_fallback_required", "metadata:normalizedSubject"],
  ] as const)("classifies %s at its precedence tier", (
    _caseName,
    message,
    internalDomains,
    linkage,
    category,
    reasonCode,
    evidence,
  ) => {
    const result = classifySalesMail({ metadata: message, internalDomains, linkage })

    expect(result).toMatchObject({
      category,
      reasonCodes: [reasonCode],
      evidenceReferences: [{
        source: evidence.startsWith("linkage:") ? "linkage" : "metadata",
        key: evidence.slice(evidence.indexOf(":") + 1),
      }],
      ruleVersion: SALES_MAIL_RULE_VERSION,
    })
    expect(result.confidence).toBeGreaterThan(0)
    expect(result.confidence).toBeLessThanOrEqual(1)
  })

  it.each([
    ["contact", { hasContactMatch: true }, "customer_buyer"],
    ["thread", { hasThreadMatch: true }, "customer_buyer"],
    ["campaign", { hasCampaignMatch: true }, "qualified_prospect"],
  ] as const)("does not exclude a %s linkage just because bulk metadata is present", (
    _linkageName,
    linkage,
    category,
  ) => {
    const result = classifySalesMail({
      metadata: metadata({
        inReplyTo: "<campaign-message@example.com>",
        headers: { listId: true, precedence: "bulk" },
      }),
      linkage,
    })

    expect(result.category).toBe(category)
    expect(result.category).not.toBe("marketing_newsletter")
  })

  it("protects a campaign match without a reply reference from a weak bulk heuristic", () => {
    const result = classifySalesMail({
      metadata: metadata({ headers: { listId: true } }),
      linkage: { hasCampaignMatch: true },
    })

    expect(result).toMatchObject({
      category: "qualified_prospect",
      reasonCodes: ["protected_campaign_linkage"],
    })
  })

  it.each([
    ["delivery-status bounce", metadata({ headers: { deliveryStatus: "failed" } }), "headers.deliveryStatus"],
    ["bounce sender", metadata({ senderAddress: "mailer-daemon@example.com" }), "senderAddress"],
    ["bounce subject", metadata({ subject: "Mail delivery failed" }), "normalizedSubject"],
    ["OOO header", metadata({ headers: { autoSubmitted: "auto-replied" } }), "headers.autoSubmitted"],
    ["OOO subject", metadata({ subject: "Out of office until Monday" }), "normalizedSubject"],
  ] as const)("cites the predicate used for %s", (_caseName, message, evidenceKey) => {
    const result = classifySalesMail({ metadata: message })

    expect(result.evidenceReferences).toEqual([{ source: "metadata", key: evidenceKey }])
  })

  it.each([
    ["bounce before spam", metadata({ subject: "Urgent: verify your password; mail delivery failed", headers: { deliveryStatus: "failed" } }), undefined, undefined, "bounce"],
    ["spam before OOO", metadata({ subject: "Automatic reply: out of office — urgent: verify your password" }), undefined, undefined, "spam_phishing"],
    ["OOO before internal", metadata({ senderAddress: "teammate@aivoya.example", subject: "Out of office" }), ["aivoya.example"], undefined, "out_of_office"],
    ["internal before protected linkage", metadata({ senderAddress: "teammate@aivoya.example" }), ["aivoya.example"], { hasContactMatch: true }, "personal_internal"],
    ["protected linkage before newsletter", metadata({ headers: { listId: true } }), undefined, { hasContactMatch: true }, "customer_buyer"],
    ["newsletter before transactional", metadata({ headers: { listId: true, autoSubmitted: "auto-generated" } }), undefined, undefined, "marketing_newsletter"],
    ["transactional before campaign reply", metadata({ inReplyTo: "<campaign-message@example.com>", headers: { autoSubmitted: "auto-generated" } }), undefined, { hasCampaignMatch: true }, "transactional_system"],
    ["campaign reply before semantic fallback", metadata({ inReplyTo: "<campaign-message@example.com>" }), undefined, { hasCampaignMatch: true }, "qualified_prospect"],
  ] as const)("keeps %s", (_caseName, message, internalDomains, linkage, expectedCategory) => {
    expect(classifySalesMail({ metadata: message, internalDomains, linkage }).category).toBe(expectedCategory)
  })
})

function metadata(overrides: Partial<InboundClassificationMetadata> = {}): InboundClassificationMetadata {
  const subject = overrides.subject ?? "Need pricing"
  return {
    senderAddress: "buyer@example.com",
    subject,
    normalizedSubject: overrides.normalizedSubject ?? subject.trim().toLowerCase(),
    rfcMessageId: "<buyer-message@example.com>",
    inReplyTo: "",
    references: [],
    headers: {},
    ...overrides,
  }
}
