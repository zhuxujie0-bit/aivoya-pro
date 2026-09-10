export type BuyerReportCapability = 'company' | 'contacts' | 'trade' | 'analysis'
export type BuyerReportProgress = 'company' | 'data' | 'analysis'
export type BuyerReportSourceStatus = 'ready' | 'cached' | 'not_configured' | 'no_match' | 'failed'
export type BuyerReportFactLabel = 'name' | 'website' | 'location' | 'industry' | 'description' | 'employees' | 'revenue' | 'foundedYear' | 'contact' | 'title' | 'email' | 'phone' | 'linkedin' | 'shipments' | 'products' | 'latestShipment' | 'suppliers' | 'firstShipment' | 'monthlyTeuRecent' | 'monthlyTeuPrior' | 'activeYears' | 'chinaSourcingShare' | 'supplierShipments' | 'tradingPartners' | 'hsCode' | 'evidence' | 'observedAt' | 'rating' | 'reviewCount' | 'socialProfile'

export interface BuyerReportFact {
  id: string
  label: BuyerReportFactLabel
  value: string | number
  sourceIds: string[]
  subject?: string
}

export interface BuyerReportStatement {
  zh: string
  en: string
  evidenceIds: string[]
}

export interface BuyerReportAnalysis {
  summary: BuyerReportStatement
  purchaseSignals: BuyerReportStatement[]
  suggestedApproach: BuyerReportStatement | null
  // Optional only for reading previously saved version-1 reports.
  timeline?: Array<{ dateFactId: string; statement: BuyerReportStatement }>
  recommendations?: { valuePoint: BuyerReportStatement | null; channelAdvice: BuyerReportStatement | null }
  contactStrategy?: BuyerReportStatement | null
  linkedinSearch?: BuyerReportStatement | null
  publicQueries?: BuyerReportStatement[]
  outreachDrafts?: { email: BuyerReportStatement | null; linkedin: BuyerReportStatement | null; whatsapp: BuyerReportStatement | null }
}

export interface LeadBuyerReport {
  version: 1 | 2
  status: 'ready' | 'partial'
  generatedAt: string
  fingerprint: string
  facts: BuyerReportFact[]
  sources: Array<{ capability: BuyerReportCapability; status: BuyerReportSourceStatus }>
  analysis: BuyerReportAnalysis | null
}
