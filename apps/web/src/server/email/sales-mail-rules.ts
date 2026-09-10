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

/**
 * 公共邮箱服务商的域名。
 *
 * internalDomains 是从本租户已连接的发件账号里推出来的：自有域名下的来信当作同事，
 * 不进销售收件箱——对企业邮箱这是对的。但用个人邮箱起步时（国内最常见的开局），
 * 发件账号是 `xxx@qq.com`，于是「同域」等于「全体 QQ 用户」，
 * 每一封来自 QQ 邮箱的真实客户回信都会被判成内部同事而丢掉。
 * 真机上那封 `1916401511@qq.com` 的询价回信就是这么消失的。
 *
 * 公共服务商的域名不构成组织归属，因此永远不作为内部域。
 */
const PUBLIC_MAILBOX_DOMAINS: ReadonlySet<string> = new Set([
  "qq.com", "foxmail.com", "163.com", "126.com", "yeah.net", "sina.com", "sina.cn",
  "sohu.com", "aliyun.com", "gmail.com", "googlemail.com", "outlook.com", "hotmail.com",
  "live.com", "msn.com", "yahoo.com", "yahoo.com.cn", "icloud.com", "me.com", "mac.com",
  "protonmail.com", "proton.me", "gmx.com", "mail.com", "zoho.com", "yandex.com", "naver.com",
])

export function isPublicMailboxDomain(domain: string): boolean {
  return PUBLIC_MAILBOX_DOMAINS.has(domain.trim().toLowerCase())
}

function isInternalSender(senderAddress: string, internalDomains: readonly string[] | undefined): boolean {
  const domain = senderAddress.split("@")[1]?.toLowerCase()
  if (!domain || isPublicMailboxDomain(domain)) return false
  return Boolean(internalDomains?.some((candidate) => candidate.trim().toLowerCase() === domain))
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
