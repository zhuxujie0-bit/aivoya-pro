import type { LeadCandidatePayload } from '@aivoya/contracts'
import { sameRegistrableDomain } from './registrable-domain.js'

export type DuplicateDecision =
  | Readonly<{ kind: 'auto_merge'; reason: 'domain' | 'place_id' | 'phone_geo' | 'name_address' }>
  | Readonly<{ kind: 'possible_duplicate'; score: number }>
  | Readonly<{ kind: 'distinct' }>

export function decideDuplicate(left: LeadCandidatePayload, right: LeadCandidatePayload): DuplicateDecision {
  // 按可注册域比较：au.australiametalstamping.com 与 australiametalstamping.com 是同一家。
  if (sameRegistrableDomain(left.primaryDomain, right.primaryDomain)) return { kind: 'auto_merge', reason: 'domain' }
  const places = new Set(left.externalIdentities.map(({ provider, externalId }) => `${provider}:${externalId}`))
  if (right.externalIdentities.some(({ provider, externalId }) => places.has(`${provider}:${externalId}`))) return { kind: 'auto_merge', reason: 'place_id' }
  const phones = new Set(left.contacts.filter(({ kind }) => kind === 'phone').map(({ normalizedValue }) => normalizedValue))
  if (right.contacts.some(({ kind, normalizedValue }) => kind === 'phone' && phones.has(normalizedValue)) && compatibleGeo(left, right)) {
    return { kind: 'auto_merge', reason: 'phone_geo' }
  }
  const nameScore = similarity(normalizeName(left.displayName), normalizeName(right.displayName))
  const addressScore = left.address && right.address ? similarity(normalizeName(left.address), normalizeName(right.address)) : 0
  if (nameScore >= 0.92 && addressScore >= 0.9) return { kind: 'auto_merge', reason: 'name_address' }
  if (nameScore >= 0.55) return { kind: 'possible_duplicate', score: nameScore }
  return { kind: 'distinct' }
}

function compatibleGeo(left: LeadCandidatePayload, right: LeadCandidatePayload): boolean {
  if (left.country && right.country && left.country.toLowerCase() !== right.country.toLowerCase()) return false
  return true
}

function normalizeName(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/&/gu, ' and ').replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\b(gmbh|ag|inc|ltd|llc|corp|corporation|company|co)\b/gu, ' ')
    .replace(/\s+/gu, ' ').trim()
}

function similarity(left: string, right: string): number {
  if (left === right) return 1
  const leftTokens = new Set(left.split(' ').filter(Boolean))
  const rightTokens = new Set(right.split(' ').filter(Boolean))
  const shared = [...leftTokens].filter((token) => rightTokens.has(token)).length
  const tokenScore = shared / Math.max(leftTokens.size, rightTokens.size, 1)
  const characterScore = 1 - levenshtein(left, right) / Math.max(left.length, right.length, 1)
  return Math.max(tokenScore, characterScore)
}

function levenshtein(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex]
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1]! + 1,
        previous[rightIndex]! + 1,
        previous[rightIndex - 1]! + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      )
    }
    previous.splice(0, previous.length, ...current)
  }
  return previous[right.length]!
}
