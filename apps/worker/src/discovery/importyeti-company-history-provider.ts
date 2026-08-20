export interface ImportYetiCompanyBol {
  id?: string
  shipmentId?: string
  billOfLadingNumber?: string
  needsDetail?: boolean
  [key: string]: unknown
}

export interface CompanyShipmentHistoryAttempt {
  kind: 'LIST' | 'DETAIL'
  companyId?: string
  bolIdentity?: string
}

export interface CompanyShipmentHistoryGap {
  evidenceKey: string
  missingFields: Array<'shipment' | 'product' | 'quantity' | 'weight' | 'monetary_value'>
}

export interface FetchCompanyShipmentHistoryInput {
  importYetiCompanyId?: string
  identityConfidence: number
  pageBudget: number
  detailBudget: number
  listCompanyBols: (companyId: string, pageBudget: number) => Promise<ImportYetiCompanyBol[]>
  fetchBolDetail: (bol: ImportYetiCompanyBol) => Promise<ImportYetiCompanyBol>
}

export type CompanyShipmentHistory =
  | { status: 'SKIPPED_UNRESOLVED' }
  | { status: 'COMPLETED'; listedBols: ImportYetiCompanyBol[]; details: ImportYetiCompanyBol[]; attempts: CompanyShipmentHistoryAttempt[]; gaps: CompanyShipmentHistoryGap[] }

/**
 * Retrieves company BOL evidence only after identity resolution. Callers supply transport so
 * this bounded orchestration never owns credentials or creates an untestable network path.
 */
export async function fetchCompanyShipmentHistory(input: FetchCompanyShipmentHistoryInput): Promise<CompanyShipmentHistory> {
  const companyId = input.importYetiCompanyId?.trim()
  if (!companyId || input.identityConfidence < 0.9) return { status: 'SKIPPED_UNRESOLVED' }
  assertBudget(input.pageBudget, 'pageBudget')
  assertBudget(input.detailBudget, 'detailBudget')

  const attempts: CompanyShipmentHistoryAttempt[] = [{ kind: 'LIST', companyId }]
  const listedBols = deduplicateBols(await input.listCompanyBols(companyId, input.pageBudget))
  const detailCandidates = listedBols.filter((bol) => bol.needsDetail !== false).slice(0, input.detailBudget)
  const detailResults = await Promise.all(detailCandidates.map(async (bol) => {
    const identity = bolIdentity(bol)
    attempts.push({ kind: 'DETAIL', bolIdentity: identity })
    return { detail: await input.fetchBolDetail(bol), identity }
  }))
  const details = detailResults.map(({ detail }) => detail)
  const gaps = [
    ...listedBols.map((bol) => gapFor('list', bol)),
    ...detailResults.map(({ detail, identity }) => gapFor('detail', detail, identity)),
  ].filter((gap): gap is CompanyShipmentHistoryGap => gap !== undefined)
    .sort((left, right) => left.evidenceKey.localeCompare(right.evidenceKey))
  return { status: 'COMPLETED', listedBols, details, attempts, gaps }
}

function deduplicateBols(bols: ImportYetiCompanyBol[]): ImportYetiCompanyBol[] {
  const unique = new Map<string, ImportYetiCompanyBol>()
  for (const bol of bols) {
    const identity = bolIdentity(bol)
    if (!unique.has(identity)) unique.set(identity, bol)
  }
  return [...unique.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, bol]) => bol)
}

function bolIdentity(bol: ImportYetiCompanyBol): string {
  const bill = nonEmpty(bol.billOfLadingNumber)
  if (bill) return `bol:${bill}`
  const shipment = nonEmpty(bol.shipmentId) ?? nonEmpty(bol.id)
  if (shipment) return `shipment:${shipment}`
  throw new Error('ImportYeti BOL requires a BOL or shipment identity')
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function gapFor(
  stage: 'list' | 'detail', bol: ImportYetiCompanyBol, requestedIdentity?: string,
): CompanyShipmentHistoryGap | undefined {
  const missingFields: CompanyShipmentHistoryGap['missingFields'] = [
    ...(hasShipmentIdentity(bol) ? [] : ['shipment'] as const),
    ...(hasAny(bol, ['productDescription', 'product_description', 'description']) ? [] : ['product'] as const),
    ...(hasAny(bol, ['quantity']) ? [] : ['quantity'] as const),
    ...(hasAny(bol, ['weight']) ? [] : ['weight'] as const),
    ...(hasAny(bol, ['monetaryValue', 'monetary_value', 'declaredValue', 'declared_value']) ? [] : ['monetary_value'] as const),
  ]
  return missingFields.length
    ? { evidenceKey: `${stage}:${requestedIdentity ?? bolIdentity(bol)}`, missingFields: [...missingFields].sort() }
    : undefined
}

function hasShipmentIdentity(bol: ImportYetiCompanyBol): boolean {
  return Boolean(nonEmpty(bol.billOfLadingNumber) ?? nonEmpty(bol.shipmentId) ?? nonEmpty(bol.id))
}

function hasAny(bol: ImportYetiCompanyBol, keys: string[]): boolean {
  return keys.some((key) => bol[key] !== undefined && bol[key] !== null && bol[key] !== '')
}

function assertBudget(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a non-negative safe integer`)
}
