import { domainToASCII } from 'node:url'

export type DeterministicIdentity = Readonly<{
  domain?: string
  placeIds: readonly string[]
  phones: readonly string[]
  normalizedName: string
  normalizedAddress?: string
}>

export type DeterministicMatchReason =
  | 'domain'
  | 'place_id'
  | 'phone_geo'
  | 'name_address'

function trimDots(value: string): string {
  return value.replace(/^\.+|\.+$/gu, '')
}

export function normalizeDomain(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined

  let hostname: string
  try {
    const input = /^[a-z][a-z0-9+.-]*:/iu.test(trimmed) ? trimmed : `https://${trimmed}`
    const url = new URL(input)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    hostname = url.hostname
  } catch {
    return undefined
  }

  const ascii = trimDots(domainToASCII(hostname).toLowerCase())
  const withoutWww = ascii.startsWith('www.') ? ascii.slice(4) : ascii
  if (!withoutWww.includes('.') || withoutWww.length > 253) return undefined
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(withoutWww)) {
    return undefined
  }
  return withoutWww
}

export function normalizeEmail(value: string | undefined): string | undefined {
  if (!value) return undefined
  const normalized = value.trim().toLowerCase()
  const at = normalized.lastIndexOf('@')
  if (at <= 0 || at === normalized.length - 1) return undefined
  const local = normalized.slice(0, at)
  const domain = normalizeDomain(normalized.slice(at + 1))
  if (!domain || local.length > 64 || normalized.length > 320) return undefined
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/u.test(local)) return undefined
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return undefined
  return `${local}@${domain}`
}

export function normalizePhone(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  const international = trimmed.startsWith('+')
  const prepared = international ? trimmed.replace(/^\+(\d{1,3})\s*\(0\)/u, '+$1') : trimmed
  const digits = prepared.replace(/\D/gu, '')
  if (digits.length < 7 || digits.length > 15) return undefined
  return international ? `+${digits}` : digits
}

function normalizeWords(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en-US')
    .replace(/&/gu, ' and ')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function normalizeCompanyName(value: string): string {
  return normalizeWords(value)
}

export function normalizeAddress(value: string | undefined): string | undefined {
  if (!value) return undefined
  const normalized = normalizeWords(value)
  return normalized || undefined
}

function intersects(left: readonly string[], right: readonly string[]): boolean {
  const values = new Set(left.filter(Boolean))
  return right.some((value) => values.has(value))
}

export function deterministicMatch(
  left: DeterministicIdentity,
  right: DeterministicIdentity,
): DeterministicMatchReason | null {
  if (left.domain && right.domain && left.domain === right.domain) return 'domain'
  if (intersects(left.placeIds, right.placeIds)) return 'place_id'

  const phoneMatches = intersects(left.phones, right.phones)
  const bothAddressesKnown = Boolean(left.normalizedAddress && right.normalizedAddress)
  const compatibleGeography = !bothAddressesKnown || left.normalizedAddress === right.normalizedAddress
  if (phoneMatches && compatibleGeography) return 'phone_geo'

  if (left.normalizedName && left.normalizedAddress
    && left.normalizedName === right.normalizedName
    && left.normalizedAddress === right.normalizedAddress) {
    return 'name_address'
  }
  return null
}
