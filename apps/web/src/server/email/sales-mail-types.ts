export const SALES_MAIL_CATEGORIES = [
  "customer_buyer",
  "qualified_prospect",
  "uncertain",
  "marketing_newsletter",
  "personal_internal",
  "transactional_system",
  "out_of_office",
  "bounce",
  "spam_phishing",
] as const

export type SalesMailCategory = typeof SALES_MAIL_CATEGORIES[number]

export const SALES_MAIL_ROUTES = ["accepted", "excluded", "uncertain"] as const
export type SalesMailRoute = typeof SALES_MAIL_ROUTES[number]

export const SAFE_CLASSIFICATION_HEADER_NAMES = {
  listId: "list-id",
  listUnsubscribe: "list-unsubscribe",
  precedence: "precedence",
  autoSubmitted: "auto-submitted",
  deliveryStatus: "delivery-status",
  campaignId: "x-campaign-id",
} as const

export type SafeClassificationHeaderName = keyof typeof SAFE_CLASSIFICATION_HEADER_NAMES

export interface SafeClassificationHeaders {
  listId?: true
  listUnsubscribe?: true
  precedence?: "bulk" | "list" | "junk"
  autoSubmitted?: "auto-generated" | "auto-notified" | "auto-replied"
  deliveryStatus?: "delivered" | "delayed" | "failed"
  campaignId?: string
}

export interface InboundClassificationMetadata {
  senderAddress: string
  subject: string
  normalizedSubject: string
  rfcMessageId: string
  inReplyTo: string
  references: string[]
  headers: SafeClassificationHeaders
}

export interface SalesMailEvidenceReference {
  source: "metadata" | "linkage"
  key: string
}

export interface SalesMailRuleResult {
  category: SalesMailCategory
  confidence: number
  reasonCodes: string[]
  evidenceReferences: SalesMailEvidenceReference[]
  ruleVersion: string
}

export interface SalesMailLinkage {
  hasContactMatch?: boolean
  hasCampaignMatch?: boolean
  hasThreadMatch?: boolean
}

export interface SalesMailRuleInput {
  metadata: InboundClassificationMetadata
  internalDomains?: readonly string[]
  linkage?: SalesMailLinkage
}
