import type {
  InboundClassificationMetadata,
  SalesMailEvidenceReference,
  SalesMailRuleInput,
  SalesMailRuleResult,
} from "./sales-mail-types"

export const SALES_MAIL_RULE_VERSION = "sales-mail-rules/v1"

export function classifySalesMail(input: SalesMailRuleInput): SalesMailRuleResult {
  const { metadata, linkage = {} } = input

  const bounceEvidence = matchedBounceEvidence(metadata)
  if (bounceEvidence) return decision("bounce", 1, "bounce_detected", bounceEvidence)
  if (isSpamOrPhishing(metadata)) return decision("spam_phishing", 0.99, "phishing_language_detected", metadataEvidence("normalizedSubject"))
  const outOfOfficeEvidence = matchedOutOfOfficeEvidence(metadata)
  if (outOfOfficeEvidence) return decision("out_of_office", 0.99, "out_of_office_detected", outOfOfficeEvidence)
  if (isInternalSender(metadata.senderAddress, input.internalDomains)) {
    return decision("personal_internal", 0.99, "internal_sender_detected", metadataEvidence("senderAddress"))
  }
  if (linkage.hasContactMatch) return decision("customer_buyer", 0.99, "protected_contact_linkage", linkageEvidence("contact"))
  if (linkage.hasThreadMatch) return decision("customer_buyer", 0.99, "protected_thread_linkage", linkageEvidence("thread"))
  if (linkage.hasCampaignMatch && !hasReplyReference(metadata)) {
    return decision("qualified_prospect", 0.98, "protected_campaign_linkage", linkageEvidence("campaign"))
  }
  if (isNewsletter(metadata) && !linkage.hasCampaignMatch) {
    return decision("marketing_newsletter", 0.98, "newsletter_headers_detected", newsletterEvidence(metadata))
  }
  if (isAutomatedTransactional(metadata)) {
    return decision("transactional_system", 0.98, "automated_transaction_detected", metadataEvidence("headers.autoSubmitted"))
  }
  if (linkage.hasCampaignMatch && hasReplyReference(metadata)) {
    return decision("qualified_prospect", 0.98, "campaign_reply_detected", linkageEvidence("campaign"))
  }
  return decision("uncertain", 0.5, "semantic_fallback_required", metadataEvidence("normalizedSubject"))
}

function decision(
  category: SalesMailRuleResult["category"],
  confidence: number,
  reasonCode: string,
  evidence: SalesMailEvidenceReference,
): SalesMailRuleResult {
  return {
    category,
    confidence,
    reasonCodes: [reasonCode],
    evidenceReferences: [evidence],
    ruleVersion: SALES_MAIL_RULE_VERSION,
  }
}

function matchedBounceEvidence(metadata: InboundClassificationMetadata): SalesMailEvidenceReference | undefined {
  if (metadata.headers.deliveryStatus === "failed") return metadataEvidence("headers.deliveryStatus")
  if (/^(?:mailer-daemon|postmaster)@/i.test(metadata.senderAddress)) return metadataEvidence("senderAddress")
  if (/(?:undeliverable|delivery(?:\s+status)?\s+notification|mail delivery failed)/i.test(metadata.normalizedSubject)) {
    return metadataEvidence("normalizedSubject")
  }
  return undefined
}

function isSpamOrPhishing(metadata: InboundClassificationMetadata): boolean {
  return /(?:verify (?:your )?(?:password|account)|urgent action required|confirm (?:your )?(?:password|account))/i.test(metadata.normalizedSubject)
}

function matchedOutOfOfficeEvidence(metadata: InboundClassificationMetadata): SalesMailEvidenceReference | undefined {
  if (metadata.headers.autoSubmitted === "auto-replied") return metadataEvidence("headers.autoSubmitted")
  if (/(?:out of (?:the )?office|automatic reply|away from (?:the )?office)/i.test(metadata.normalizedSubject)) {
    return metadataEvidence("normalizedSubject")
  }
  return undefined
}

function isInternalSender(senderAddress: string, internalDomains: readonly string[] | undefined): boolean {
  const domain = senderAddress.split("@")[1]?.toLowerCase()
  return Boolean(domain && internalDomains?.some((candidate) => candidate.trim().toLowerCase() === domain))
}

function isNewsletter(metadata: InboundClassificationMetadata): boolean {
  return Boolean(
    metadata.headers.listId
    || metadata.headers.listUnsubscribe
    || metadata.headers.precedence,
  )
}

function isAutomatedTransactional(metadata: InboundClassificationMetadata): boolean {
  return metadata.headers.autoSubmitted === "auto-generated" || metadata.headers.autoSubmitted === "auto-notified"
}

function hasReplyReference(metadata: InboundClassificationMetadata): boolean {
  return Boolean(metadata.inReplyTo || metadata.references.length)
}

function metadataEvidence(key: string): SalesMailEvidenceReference {
  return { source: "metadata", key }
}

function linkageEvidence(key: string): SalesMailEvidenceReference {
  return { source: "linkage", key }
}

function newsletterEvidence(metadata: InboundClassificationMetadata): SalesMailEvidenceReference {
  if (metadata.headers.listId) return metadataEvidence("headers.listId")
  if (metadata.headers.listUnsubscribe) return metadataEvidence("headers.listUnsubscribe")
  return metadataEvidence("headers.precedence")
}
