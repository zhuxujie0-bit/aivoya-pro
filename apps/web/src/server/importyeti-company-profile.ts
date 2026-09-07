import type { SafeProviderValue } from "./importyeti-company-profile-repository"
import type { ImportYetiSalesBrief } from "./importyeti-sales-brief"

export const IMPORTYETI_PROFILE_SCHEMA_VERSION = "importyeti-company-profile-v1"

export interface TradeSupplier {
  name: string
  country?: string
  shipments12m?: number
  businessLength?: string
  isNew?: boolean
  additionalFields: Record<string, SafeProviderValue>
}

export interface ImportYetiHsCodeNode {
  hsCode?: string
  shipments?: number
  shipments12m?: number
  weight?: number
  teu?: number
  description?: string
  isActive?: boolean
  children: ImportYetiHsCodeNode[]
  additionalFields: Record<string, SafeProviderValue>
}

export interface ImportYetiProfileRow {
  name?: string
  country?: string
  shipments?: number
  shipments12m?: number
  businessLength?: string
  isNew?: boolean
  additionalFields: Record<string, SafeProviderValue>
}

export interface CompleteImportYetiCompanyProfile {
  identity?: { title?: string; aliases: string[]; country?: string; countryCode?: string }
  contacts?: {
    address?: string
    addressPlain?: string
    website?: string
    phoneNumber?: string
    otherWebsites: Array<{ website?: string; frequency?: number; additionalFields: Record<string, SafeProviderValue> }>
    otherAddresses: Array<Record<string, SafeProviderValue>>
    contactInfo?: SafeProviderValue
  }
  shipmentSummary: {
    firstShipmentDate?: string
    lastShipmentDate?: string
    totalShipments?: number
    monthlyTeuRecent?: number
    monthlyTeuPrior?: number
    activeYears?: number
    monthsSinceLastShipment?: number
    trend?: "increasing" | "declining" | "steady"
    chinaShipmentSharePct?: number
  }
  hsCodes: ImportYetiHsCodeNode[]
  suppliers: ImportYetiProfileRow[]
  tradingPartners: ImportYetiProfileRow[]
  logistics: Record<string, SafeProviderValue>
  additionalFields: Record<string, SafeProviderValue>
}

export interface CompanyTradeDetail {
  slug: string
  firstShipmentDate?: string
  lastShipmentDate?: string
  activeYears?: number
  monthsSinceLastShipment?: number
  trend?: "increasing" | "declining" | "steady"
  monthlyTeuRecent?: number
  monthlyTeuPrior?: number
  totalShipments?: number
  chinaShipmentSharePct?: number
  suppliers?: TradeSupplier[]
  newSupplierSignal?: boolean
  salesBrief?: ImportYetiSalesBrief
  profile: CompleteImportYetiCompanyProfile
}

const EXACT_SECRET_KEYS = new Set([
  "apikey", "authorization", "cookie", "setcookie", "token", "accesstoken", "refreshtoken",
  "secret", "password", "requestheaders",
])

const TOP_LEVEL_IDENTITY_KEYS = ["title", "also_known_names", "country", "country_code"] as const
const TOP_LEVEL_CONTACT_KEYS = [
  "address", "address_plain", "website", "phone_number", "other_websites", "other_addresses", "contact_info",
] as const
const TOP_LEVEL_SUMMARY_KEYS = ["date_range", "total_shipments", "avg_teu_per_month"] as const
const TOP_LEVEL_PROFILE_KEYS = ["hs_codes", "suppliers_table", "trading_partners", "trading_partners_table"] as const
const LOGISTICS_KEYS = [
  "carriers_per_country", "carriers", "countries_per_carrier", "countries_table", "ports", "ports_per_country",
  "shipping_ports", "entry_ports", "exit_ports", "countries", "logistics",
] as const

/**
 * Converts a successful ImportYeti `data` object into frontend-safe JSON. The
 * output intentionally preserves ordinary business contact and unknown fields.
 */
export function sanitizeImportYetiProfileData(value: unknown): Record<string, SafeProviderValue> | null {
  if (!isPlainRecord(value)) return null
  return sanitizeRecord(value)
}

export function normalizeCompleteImportYetiProfile(input: {
  slug: string
  profileData: Record<string, SafeProviderValue>
  now: string
}): CompanyTradeDetail {
  const data = sanitizeImportYetiProfileData(input.profileData) ?? {}
  const identity = normalizeIdentity(data)
  const contacts = normalizeContacts(data)
  const shipmentSummary = normalizeShipmentSummary(data, input.now)
  const suppliers = rowsFrom(data.suppliers_table)
  const tradingPartners = [
    ...rowsFrom(data.trading_partners),
    ...rowsFrom(data.trading_partners_table),
  ]
  const legacySuppliers = suppliers.flatMap(toLegacySupplier)
  const chinaShipmentSharePct = chinaShare(legacySuppliers)
  const profile: CompleteImportYetiCompanyProfile = {
    ...(identity ? { identity } : {}),
    ...(contacts ? { contacts } : {}),
    shipmentSummary: { ...shipmentSummary, ...(chinaShipmentSharePct === undefined ? {} : { chinaShipmentSharePct }) },
    hsCodes: hsCodeNodesFrom(data.hs_codes),
    suppliers,
    tradingPartners,
    logistics: pickKeys(data, LOGISTICS_KEYS),
    additionalFields: profileAdditionalFields(data),
  }

  return {
    slug: input.slug,
    firstShipmentDate: shipmentSummary.firstShipmentDate,
    lastShipmentDate: shipmentSummary.lastShipmentDate,
    activeYears: shipmentSummary.activeYears,
    monthsSinceLastShipment: shipmentSummary.monthsSinceLastShipment,
    trend: shipmentSummary.trend,
    monthlyTeuRecent: shipmentSummary.monthlyTeuRecent === undefined ? undefined : Math.round(shipmentSummary.monthlyTeuRecent),
    monthlyTeuPrior: shipmentSummary.monthlyTeuPrior === undefined ? undefined : Math.round(shipmentSummary.monthlyTeuPrior),
    totalShipments: shipmentSummary.totalShipments,
    chinaShipmentSharePct,
    ...(legacySuppliers.length ? { suppliers: legacySuppliers } : {}),
    newSupplierSignal: suppliers.some((supplier) => supplier.isNew === true),
    profile,
  }
}

function sanitizeValue(value: unknown): SafeProviderValue | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const safe = sanitizeValue(item)
      return safe === undefined ? [] : [safe]
    })
  }
  return isPlainRecord(value) ? sanitizeRecord(value) : undefined
}

function sanitizeRecord(value: Record<string, unknown>): Record<string, SafeProviderValue> {
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (isForbiddenProviderKey(key)) return []
    const safe = sanitizeValue(item)
    return safe === undefined ? [] : [[key, safe]]
  }))
}

function isForbiddenProviderKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, "")
  return EXACT_SECRET_KEYS.has(normalized)
    || normalized.includes("apikey")
    || normalized.includes("authorization")
    || normalized.includes("cookie")
    || normalized.includes("token")
    || normalized.includes("secret")
    || normalized.includes("password")
    || normalized.includes("header")
    || normalized.includes("error")
    || normalized.includes("balance")
    || normalized.includes("credit")
    || /account(?:state|status|balance|credit)/u.test(normalized)
}

function normalizeIdentity(data: Record<string, SafeProviderValue>): CompleteImportYetiCompanyProfile["identity"] | undefined {
  const title = stringValue(data.title)
  const country = stringValue(data.country)
  const countryCode = stringValue(data.country_code)
  const aliases = stringArray(data.also_known_names)
  if (title === undefined && country === undefined && countryCode === undefined && aliases.length === 0) return undefined
  return {
    ...(title === undefined ? {} : { title }),
    aliases,
    ...(country === undefined ? {} : { country }),
    ...(countryCode === undefined ? {} : { countryCode }),
  }
}

function normalizeContacts(data: Record<string, SafeProviderValue>): CompleteImportYetiCompanyProfile["contacts"] | undefined {
  const address = stringValue(data.address)
  const addressPlain = stringValue(data.address_plain)
  const website = stringValue(data.website)
  const phoneNumber = stringValue(data.phone_number)
  const otherWebsites = websiteRowsFrom(data.other_websites)
  const otherAddresses = recordArray(data.other_addresses)
  const contactInfo = data.contact_info
  if (
    address === undefined && addressPlain === undefined && website === undefined && phoneNumber === undefined
    && otherWebsites.length === 0 && otherAddresses.length === 0 && contactInfo === undefined
  ) return undefined
  return {
    ...(address === undefined ? {} : { address }),
    ...(addressPlain === undefined ? {} : { addressPlain }),
    ...(website === undefined ? {} : { website }),
    ...(phoneNumber === undefined ? {} : { phoneNumber }),
    otherWebsites,
    otherAddresses,
    ...(contactInfo === undefined ? {} : { contactInfo }),
  }
}

function normalizeShipmentSummary(data: Record<string, SafeProviderValue>, now: string): CompleteImportYetiCompanyProfile["shipmentSummary"] {
  const range = recordValue(data.date_range)
  const firstShipmentDate = parseImportYetiDate(range?.start_date)
  const lastShipmentDate = parseImportYetiDate(range?.end_date)
  const recent = numberValue(recordValue(data.avg_teu_per_month)?.["12m"])
  const prior = numberValue(recordValue(data.avg_teu_per_month)?.["12_24m"])
  const trend = trendFrom(recent, prior)
  const activeYears = firstShipmentDate && lastShipmentDate
    ? Math.max(0, new Date(lastShipmentDate).getUTCFullYear() - new Date(firstShipmentDate).getUTCFullYear())
    : undefined
  return {
    ...(firstShipmentDate === undefined ? {} : { firstShipmentDate }),
    ...(lastShipmentDate === undefined ? {} : { lastShipmentDate }),
    ...(numberValue(data.total_shipments) === undefined ? {} : { totalShipments: numberValue(data.total_shipments) }),
    ...(recent === undefined ? {} : { monthlyTeuRecent: recent }),
    ...(prior === undefined ? {} : { monthlyTeuPrior: prior }),
    ...(activeYears === undefined ? {} : { activeYears }),
    ...(monthsBetween(lastShipmentDate, now) === undefined ? {} : { monthsSinceLastShipment: monthsBetween(lastShipmentDate, now) }),
    ...(trend === undefined ? {} : { trend }),
  }
}

function hsCodeNodesFrom(value: SafeProviderValue | undefined): ImportYetiHsCodeNode[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const row = recordValue(item)
    return row ? [hsCodeNodeFrom(row)] : []
  })
}

function hsCodeNodeFrom(row: Record<string, SafeProviderValue>): ImportYetiHsCodeNode {
  const hsCode = stringValue(row.hs_code)
  const shipments = numberValue(row.shipments)
  const shipments12m = numberValue(row.shipments_12m)
  const weight = numberValue(row.weight)
  const teu = numberValue(row.teu)
  const description = stringValue(row.description)
  const isActive = booleanValue(row.is_active)
  const consumedKeys = [
    ...(hsCode === undefined ? [] : ["hs_code"]),
    ...(shipments === undefined ? [] : ["shipments"]),
    ...(shipments12m === undefined ? [] : ["shipments_12m"]),
    ...(weight === undefined ? [] : ["weight"]),
    ...(teu === undefined ? [] : ["teu"]),
    ...(description === undefined ? [] : ["description"]),
    ...(isActive === undefined ? [] : ["is_active"]),
    ...(Array.isArray(row.children) ? ["children"] : []),
  ]
  const additionalFields = omitKeys(row, consumedKeys)
  addArrayRemainder(additionalFields, "children", row.children, isPlainSafeRecord)
  return {
    ...(hsCode === undefined ? {} : { hsCode }),
    ...(shipments === undefined ? {} : { shipments }),
    ...(shipments12m === undefined ? {} : { shipments12m }),
    ...(weight === undefined ? {} : { weight }),
    ...(teu === undefined ? {} : { teu }),
    ...(description === undefined ? {} : { description }),
    ...(isActive === undefined ? {} : { isActive }),
    children: hsCodeNodesFrom(row.children),
    additionalFields,
  }
}

function rowsFrom(value: SafeProviderValue | undefined): ImportYetiProfileRow[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const row = recordValue(item)
    return row ? [profileRowFrom(row)] : []
  })
}

function profileRowFrom(row: Record<string, SafeProviderValue>): ImportYetiProfileRow {
  const name = firstStringField(row, ["supplier_name", "partner_name", "company_name", "name"])
  const country = firstStringField(row, ["supplier_address_country", "partner_address_country", "country", "country_name"])
  const shipments = firstNumberField(row, ["shipments", "total_shipments"])
  const shipments12m = firstNumberField(row, ["shipments_12m"])
  const businessLength = fieldValue(row, "business_length", stringValue)
  const isNew = firstBooleanField(row, ["is_new_supplier", "is_new"])
  const consumedKeys = [name?.key, country?.key, shipments?.key, shipments12m?.key, businessLength?.key, isNew?.key]
    .filter((key): key is string => key !== undefined)
  return {
    ...(name === undefined ? {} : { name: name.value }),
    ...(country === undefined ? {} : { country: country.value }),
    ...(shipments === undefined ? {} : { shipments: shipments.value }),
    ...(shipments12m === undefined ? {} : { shipments12m: shipments12m.value }),
    ...(businessLength === undefined ? {} : { businessLength: businessLength.value }),
    ...(isNew === undefined ? {} : { isNew: isNew.value }),
    additionalFields: omitKeys(row, consumedKeys),
  }
}

function toLegacySupplier(row: ImportYetiProfileRow): TradeSupplier[] {
  if (!row.name) return []
  return [{
    name: row.name,
    ...(row.country === undefined ? {} : { country: row.country }),
    ...(row.shipments12m === undefined ? {} : { shipments12m: row.shipments12m }),
    ...(row.businessLength === undefined ? {} : { businessLength: row.businessLength }),
    ...(row.isNew === undefined ? {} : { isNew: row.isNew }),
    additionalFields: row.additionalFields,
  }]
}

function websiteRowsFrom(value: SafeProviderValue | undefined): Array<{ website?: string; frequency?: number; additionalFields: Record<string, SafeProviderValue> }> {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const row = recordValue(item)
    if (!row) return []
    const website = firstStringField(row, ["website", "url"])
    const frequency = fieldValue(row, "frequency", numberValue)
    const consumedKeys = [website?.key, frequency?.key].filter((key): key is string => key !== undefined)
    return [{
      ...(website === undefined ? {} : { website: website.value }),
      ...(frequency === undefined ? {} : { frequency: frequency.value }),
      additionalFields: omitKeys(row, consumedKeys),
    }]
  })
}

function recordArray(value: SafeProviderValue | undefined): Array<Record<string, SafeProviderValue>> {
  return Array.isArray(value) ? value.flatMap((item) => {
    const record = recordValue(item)
    return record ? [record] : []
  }) : []
}

function pickKeys(data: Record<string, SafeProviderValue>, keys: readonly string[]): Record<string, SafeProviderValue> {
  return Object.fromEntries(keys.flatMap((key) => data[key] === undefined ? [] : [[key, data[key]]]))
}

function profileAdditionalFields(data: Record<string, SafeProviderValue>): Record<string, SafeProviderValue> {
  const additional = omitKeys(data, [
    ...TOP_LEVEL_IDENTITY_KEYS,
    ...TOP_LEVEL_CONTACT_KEYS,
    ...TOP_LEVEL_SUMMARY_KEYS,
    ...TOP_LEVEL_PROFILE_KEYS,
    ...LOGISTICS_KEYS,
  ])

  for (const key of ["title", "country", "country_code", "address", "address_plain", "website", "phone_number"] as const) {
    addMalformedValue(additional, key, data[key], (value) => stringValue(value) !== undefined)
  }
  addArrayRemainder(additional, "also_known_names", data.also_known_names, (value) => typeof value === "string")
  addArrayRemainder(additional, "other_websites", data.other_websites, isPlainSafeRecord)
  addArrayRemainder(additional, "other_addresses", data.other_addresses, isPlainSafeRecord)
  addMalformedValue(additional, "total_shipments", data.total_shipments, (value) => numberValue(value) !== undefined)
  addObjectValueRemainder(additional, "date_range", data.date_range, {
    start_date: (value) => parseImportYetiDate(value) !== undefined,
    end_date: (value) => parseImportYetiDate(value) !== undefined,
  })
  addObjectValueRemainder(additional, "avg_teu_per_month", data.avg_teu_per_month, {
    "12m": (value) => numberValue(value) !== undefined,
    "12_24m": (value) => numberValue(value) !== undefined,
  })
  addArrayRemainder(additional, "hs_codes", data.hs_codes, isPlainSafeRecord)
  addArrayRemainder(additional, "suppliers_table", data.suppliers_table, isPlainSafeRecord)
  addArrayRemainder(additional, "trading_partners", data.trading_partners, isPlainSafeRecord)
  addArrayRemainder(additional, "trading_partners_table", data.trading_partners_table, isPlainSafeRecord)
  return additional
}

function addMalformedValue(
  target: Record<string, SafeProviderValue>,
  key: string,
  value: SafeProviderValue | undefined,
  isRepresented: (value: SafeProviderValue) => boolean,
): void {
  if (value !== undefined && !isRepresented(value)) target[key] = value
}

function addArrayRemainder(
  target: Record<string, SafeProviderValue>,
  key: string,
  value: SafeProviderValue | undefined,
  isRepresented: (value: SafeProviderValue) => boolean,
): void {
  if (value === undefined) return
  if (!Array.isArray(value)) {
    target[key] = value
    return
  }
  const remaining = value.filter((item) => !isRepresented(item))
  if (remaining.length > 0) target[key] = remaining
}

function addObjectValueRemainder(
  target: Record<string, SafeProviderValue>,
  key: string,
  value: SafeProviderValue | undefined,
  representedFields: Record<string, (value: SafeProviderValue) => boolean>,
): void {
  if (value === undefined) return
  const source = recordValue(value)
  if (!source) {
    target[key] = value
    return
  }
  const remaining = Object.fromEntries(Object.entries(source).filter(([field, fieldValue]) => {
    const isRepresented = representedFields[field]
    return !isRepresented || !isRepresented(fieldValue)
  }))
  if (Object.keys(remaining).length > 0) target[key] = remaining
}

function omitKeys(data: Record<string, SafeProviderValue>, keys: readonly string[]): Record<string, SafeProviderValue> {
  const omitted = new Set(keys)
  return Object.fromEntries(Object.entries(data).filter(([key]) => !omitted.has(key)))
}

function chinaShare(suppliers: TradeSupplier[]): number | undefined {
  const total = suppliers.reduce((sum, supplier) => sum + (supplier.shipments12m ?? 0), 0)
  if (total <= 0) return undefined
  const china = suppliers
    .filter((supplier) => /china|hong kong/iu.test(supplier.country ?? ""))
    .reduce((sum, supplier) => sum + (supplier.shipments12m ?? 0), 0)
  return Math.round((china / total) * 100)
}

function trendFrom(recent: number | undefined, prior: number | undefined): CompanyTradeDetail["trend"] | undefined {
  if (recent === undefined || prior === undefined || prior <= 0) return undefined
  if (recent > prior * 1.15) return "increasing"
  if (recent < prior * 0.85) return "declining"
  return "steady"
}

/** ImportYeti dates are DD/MM/YYYY; return ISO YYYY-MM-DD. */
function parseImportYetiDate(value: SafeProviderValue | undefined): string | undefined {
  const match = stringValue(value)?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u)
  if (!match) return undefined
  const [, day, month, year] = match
  const numericDay = Number(day)
  const numericMonth = Number(month)
  if (numericMonth < 1 || numericMonth > 12 || numericDay < 1 || numericDay > 31) return undefined
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
}

function monthsBetween(fromIso: string | undefined, nowIso: string): number | undefined {
  if (!fromIso) return undefined
  const from = new Date(`${fromIso}T00:00:00Z`)
  const now = new Date(nowIso)
  if (Number.isNaN(from.getTime()) || Number.isNaN(now.getTime())) return undefined
  return Math.max(0, (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + now.getUTCMonth() - from.getUTCMonth())
}

interface ExtractedField<T> {
  key: string
  value: T
}

function fieldValue<T>(
  row: Record<string, SafeProviderValue>,
  key: string,
  extract: (value: SafeProviderValue | undefined) => T | undefined,
): ExtractedField<T> | undefined {
  const value = extract(row[key])
  return value === undefined ? undefined : { key, value }
}

function firstStringField(row: Record<string, SafeProviderValue>, keys: readonly string[]): ExtractedField<string> | undefined {
  for (const key of keys) {
    const value = stringValue(row[key])
    if (value !== undefined) return { key, value }
  }
  return undefined
}

function firstNumberField(row: Record<string, SafeProviderValue>, keys: readonly string[]): ExtractedField<number> | undefined {
  for (const key of keys) {
    const value = numberValue(row[key])
    if (value !== undefined) return { key, value }
  }
  return undefined
}

function firstBooleanField(row: Record<string, SafeProviderValue>, keys: readonly string[]): ExtractedField<boolean> | undefined {
  for (const key of keys) {
    const value = booleanValue(row[key])
    if (value !== undefined) return { key, value }
  }
  return undefined
}

function stringArray(value: SafeProviderValue | undefined): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function stringValue(value: SafeProviderValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined
}

function numberValue(value: SafeProviderValue | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function booleanValue(value: SafeProviderValue | undefined): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

function recordValue(value: SafeProviderValue | undefined): Record<string, SafeProviderValue> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, SafeProviderValue>
    : undefined
}

function isPlainSafeRecord(value: SafeProviderValue): boolean {
  return recordValue(value) !== undefined
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
