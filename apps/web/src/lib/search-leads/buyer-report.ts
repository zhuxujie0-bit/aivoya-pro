export type BuyerReportCapability = 'company' | 'contacts' | 'trade' | 'analysis'
export type BuyerReportSourceStatus = 'ready' | 'cached' | 'not_configured' | 'no_match' | 'failed'
export type BuyerReportFactLabel = 'name' | 'website' | 'location' | 'industry' | 'description' | 'employees' | 'revenue' | 'foundedYear' | 'contact' | 'title' | 'email' | 'phone' | 'linkedin' | 'shipments' | 'products' | 'latestShipment' | 'suppliers'

export interface BuyerReportFact {
  id: string
  label: BuyerReportFactLabel
  value: string | number
  sourceIds: string[]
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
}

export interface LeadBuyerReport {
  version: 1
  status: 'ready' | 'partial'
  generatedAt: string
  fingerprint: string
  facts: BuyerReportFact[]
  sources: Array<{ capability: BuyerReportCapability; status: BuyerReportSourceStatus }>
  analysis: BuyerReportAnalysis | null
}
