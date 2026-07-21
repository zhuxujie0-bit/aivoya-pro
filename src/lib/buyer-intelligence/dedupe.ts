export interface ProviderIdentity {
  provider: string
  id: string
}

export interface DedupeCompanyInput {
  id: string
  name: string
  legalName?: string
  domain?: string
  aliases?: readonly string[]
  providerIdentities?: readonly ProviderIdentity[]
  sourceIds?: readonly string[]
}

export interface DedupeContactInput {
  id: string
  fullName?: string
  firstName?: string
  lastName?: string
  email?: string
  linkedinUrl?: string
  companyKey?: string
  companyDomain?: string
  companyName?: string
  providerIdentities?: readonly ProviderIdentity[]
  sourceIds?: readonly string[]
}

export interface DedupeReason {
  code: "domain" | "normalized_name" | "alias" | "provider_id" | "email" | "linkedin" | "name_company" | "weak_name_similarity"
  confidence: number
  detail: string
}

export interface DedupeCompanyRecord extends DedupeCompanyInput {
  normalizedName: string
  normalizedDomain?: string
  aliases: string[]
  providerIdentities: ProviderIdentity[]
  sourceIds: string[]
}

export interface DedupeContactRecord extends DedupeContactInput {
  normalizedFullName: string
  normalizedEmail?: string
  normalizedLinkedinUrl?: string
  normalizedCompanyKey?: string
  providerIdentities: ProviderIdentity[]
  sourceIds: string[]
}

export function normalizeCompanyName(value: string | undefined | null): string {
  const suffixes = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company"])
  const tokens = (value ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  while (tokens.length > 0 && suffixes.has(tokens[tokens.length - 1] ?? "")) {
    tokens.pop()
  }

  return tokens.join(" ")
}

export function normalizeDomain(value: string | undefined | null): string {
  const raw = (value ?? "").trim().toLowerCase()
  if (!raw) return ""
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`)
    return url.hostname.replace(/^www\./, "")
  } catch {
    return raw.split(/[/?#]/)[0]?.replace(/^www\./, "") ?? ""
  }
}

export function dedupeCompanies(companies: readonly DedupeCompanyInput[]) {
  const records = companies.map(toCompanyRecord)
  const used = new Set<string>()
  const uniqueCompanies: DedupeCompanyRecord[] = []
  const duplicateGroups: Array<{
    winner: DedupeCompanyRecord
    records: DedupeCompanyRecord[]
    duplicateIds: string[]
    mergedAliases: string[]
    mergedProviderIdentities: ProviderIdentity[]
    mergedSourceIds: string[]
    reason: DedupeReason
  }> = []

  records.forEach((record, index) => {
    if (used.has(record.id)) return
    const duplicates = records.slice(index + 1).filter((candidate) => isStrongCompanyDuplicate(record, candidate))
    duplicates.forEach((duplicate) => used.add(duplicate.id))
    const merged = mergeCompanyRecords([record, ...duplicates])
    uniqueCompanies.push(merged)
    if (duplicates.length > 0) {
      duplicateGroups.push({
        winner: merged,
        records: [record, ...duplicates],
        duplicateIds: duplicates.map((duplicate) => duplicate.id),
        mergedAliases: merged.aliases,
        mergedProviderIdentities: merged.providerIdentities,
        mergedSourceIds: merged.sourceIds,
        reason: getCompanyReason(record, duplicates[0] ?? record),
      })
    }
  })

  const possibleDuplicates = records.flatMap((left, index) =>
    records.slice(index + 1)
      .filter((right) => !isStrongCompanyDuplicate(left, right) && sharesFirstTokens(left.normalizedName, right.normalizedName))
      .map((right) => ({
        left,
        right,
        reason: {
          code: "weak_name_similarity" as const,
          confidence: 0.45,
          detail: "Names share weak terms but do not meet a strong merge rule.",
        },
      })),
  )

  return { uniqueCompanies, duplicateGroups, possibleDuplicates }
}

export function dedupeContacts(contacts: readonly DedupeContactInput[]) {
  const records = contacts.map(toContactRecord)
  const used = new Set<string>()
  const uniqueContacts: DedupeContactRecord[] = []
  const duplicateGroups: Array<{
    winner: DedupeContactRecord
    records: DedupeContactRecord[]
    duplicateIds: string[]
    mergedProviderIdentities: ProviderIdentity[]
    mergedSourceIds: string[]
    reason: DedupeReason
  }> = []

  records.forEach((record, index) => {
    if (used.has(record.id)) return
    const duplicates = records.slice(index + 1).filter((candidate) => isStrongContactDuplicate(record, candidate))
    duplicates.forEach((duplicate) => used.add(duplicate.id))
    const merged = mergeContactRecords([record, ...duplicates])
    uniqueContacts.push(merged)
    if (duplicates.length > 0) {
      duplicateGroups.push({
        winner: merged,
        records: [record, ...duplicates],
        duplicateIds: duplicates.map((duplicate) => duplicate.id),
        mergedProviderIdentities: merged.providerIdentities,
        mergedSourceIds: merged.sourceIds,
        reason: getContactReason(record, duplicates[0] ?? record),
      })
    }
  })

  return { uniqueContacts, duplicateGroups, possibleDuplicates: [] }
}

function toCompanyRecord(company: DedupeCompanyInput): DedupeCompanyRecord {
  return {
    ...company,
    normalizedName: normalizeCompanyName(company.legalName ?? company.name),
    normalizedDomain: normalizeDomain(company.domain) || undefined,
    aliases: [...new Set(company.aliases ?? [])],
    providerIdentities: [...(company.providerIdentities ?? [])],
    sourceIds: [...(company.sourceIds ?? [])],
  }
}

function toContactRecord(contact: DedupeContactInput): DedupeContactRecord {
  const fullName = contact.fullName ?? [contact.firstName, contact.lastName].filter(Boolean).join(" ")
  return {
    ...contact,
    normalizedFullName: normalizeCompanyName(fullName),
    normalizedEmail: contact.email?.trim().toLowerCase(),
    normalizedLinkedinUrl: normalizeLinkedin(contact.linkedinUrl),
    normalizedCompanyKey: contact.companyKey ?? (normalizeDomain(contact.companyDomain) || normalizeCompanyName(contact.companyName)),
    providerIdentities: [...(contact.providerIdentities ?? [])],
    sourceIds: [...(contact.sourceIds ?? [])],
  }
}

function isStrongCompanyDuplicate(left: DedupeCompanyRecord, right: DedupeCompanyRecord): boolean {
  if (left.normalizedDomain && left.normalizedDomain === right.normalizedDomain) return true
  if (left.normalizedName && left.normalizedName === right.normalizedName) return true
  if (left.aliases.map(normalizeCompanyName).includes(right.normalizedName)) return true
  return left.providerIdentities.some((identity) => right.providerIdentities.some((other) => identity.provider === other.provider && identity.id === other.id))
}

function getCompanyReason(left: DedupeCompanyRecord, right: DedupeCompanyRecord): DedupeReason {
  if (left.normalizedDomain && left.normalizedDomain === right.normalizedDomain) {
    return { code: "domain", confidence: 0.98, detail: "Primary domains match." }
  }
  if (left.normalizedName === right.normalizedName) {
    return { code: "normalized_name", confidence: 0.9, detail: "Normalized legal names match." }
  }
  return { code: "alias", confidence: 0.85, detail: "Company alias matched normalized name." }
}

function isStrongContactDuplicate(left: DedupeContactRecord, right: DedupeContactRecord): boolean {
  if (left.normalizedEmail && left.normalizedEmail === right.normalizedEmail) return true
  if (left.normalizedLinkedinUrl && left.normalizedLinkedinUrl === right.normalizedLinkedinUrl) return true
  return Boolean(left.normalizedFullName && left.normalizedFullName === right.normalizedFullName && left.normalizedCompanyKey && left.normalizedCompanyKey === right.normalizedCompanyKey)
}

function getContactReason(left: DedupeContactRecord, right: DedupeContactRecord): DedupeReason {
  if (left.normalizedEmail && left.normalizedEmail === right.normalizedEmail) {
    return { code: "email", confidence: 0.99, detail: "Email addresses match." }
  }
  if (left.normalizedLinkedinUrl && left.normalizedLinkedinUrl === right.normalizedLinkedinUrl) {
    return { code: "linkedin", confidence: 0.95, detail: "LinkedIn URLs match." }
  }
  return { code: "name_company", confidence: 0.8, detail: "Name and company match." }
}

function mergeCompanyRecords(records: readonly DedupeCompanyRecord[]): DedupeCompanyRecord {
  const first = records[0]
  if (!first) throw new Error("Cannot merge empty company group")
  return {
    ...first,
    aliases: [...new Set(records.flatMap((record) => [record.name, record.legalName, ...record.aliases].filter((value): value is string => Boolean(value))))],
    providerIdentities: uniqueIdentities(records.flatMap((record) => record.providerIdentities)),
    sourceIds: [...new Set(records.flatMap((record) => record.sourceIds))],
  }
}

function mergeContactRecords(records: readonly DedupeContactRecord[]): DedupeContactRecord {
  const first = records[0]
  if (!first) throw new Error("Cannot merge empty contact group")
  return {
    ...first,
    providerIdentities: uniqueIdentities(records.flatMap((record) => record.providerIdentities)),
    sourceIds: [...new Set(records.flatMap((record) => record.sourceIds))],
  }
}

function uniqueIdentities(identities: readonly ProviderIdentity[]): ProviderIdentity[] {
  const seen = new Set<string>()
  return identities.filter((identity) => {
    const key = `${identity.provider}:${identity.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function sharesFirstTokens(left: string, right: string): boolean {
  const leftTokens = left.split(" ")
  const rightTokens = right.split(" ")
  return leftTokens.length > 0 && rightTokens.length > 0 && leftTokens[0] === rightTokens[0]
}

function normalizeLinkedin(value: string | undefined): string | undefined {
  return value?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "")
}
