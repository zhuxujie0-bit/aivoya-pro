const REGION_LOCALES = ['en', 'zh-Hans', 'zh-Hant'] as const

let regionAliases: Map<string, string> | undefined

/** Resolve ISO alpha-2 codes and platform region names to one country identity. */
export function sameCountry(left: string, right: string): boolean {
  const normalizedLeft = normalizeRegionText(left)
  const normalizedRight = normalizeRegionText(right)
  if (normalizedLeft && normalizedLeft === normalizedRight) return true
  const leftIdentity = countryIdentity(left)
  const rightIdentity = countryIdentity(right)
  return Boolean(leftIdentity && rightIdentity && leftIdentity === rightIdentity)
}

/** What a set of target geographies looks like once the exclusion list is applied. */
export interface CountryExclusionScope {
  readonly status: 'ok' | 'excluded' | 'unknown'
  /** For `unknown`, the names that resolve to no country; for `excluded`, the targets that are excluded. */
  readonly values: readonly string[]
}

/**
 * Decide whether any target geography is ruled out by an exclusion list.
 *
 * Guanlan calls this before compiling a search plan and fails closed on
 * `unknown`, so a name nobody can resolve must not quietly pass as "not
 * excluded" — that is how a plan ends up targeting a market the product
 * profile forbids. Unlike `sameCountry`, which accepts any two-letter string
 * as a code so that identical inputs compare equal, this treats a two-letter
 * string that names no real region as unresolved.
 */
export function evaluateCountryExclusions(
  targets: readonly string[],
  excluded: readonly string[],
): CountryExclusionScope {
  const unresolved = unique([...targets, ...excluded].filter((value) => strictCountryIdentity(value) === undefined))
  if (unresolved.length > 0) return { status: 'unknown', values: unresolved }
  const hits = unique(targets.filter((target) => excluded.some((entry) => sameCountry(target, entry))))
  if (hits.length > 0) return { status: 'excluded', values: hits }
  return { status: 'ok', values: [] }
}

function strictCountryIdentity(value: string): string | undefined {
  const identity = countryIdentity(value)
  if (identity === undefined) return undefined
  return knownCodes().has(identity) ? identity : undefined
}

let codeIndex: Set<string> | undefined

function knownCodes(): Set<string> {
  if (!codeIndex) codeIndex = new Set(aliases().values())
  return codeIndex
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function countryIdentity(value: string): string | undefined {
  const normalized = normalizeRegionText(value)
  if (!normalized) return undefined
  const code = value.trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(code)) return code
  return aliases().get(normalized)
}

function aliases(): Map<string, string> {
  if (regionAliases) return regionAliases
  const resolved = new Map<string, string>()
  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second)
      for (const locale of REGION_LOCALES) {
        try {
          const name = new Intl.DisplayNames([locale], { type: 'region' }).of(code)
          if (name && name !== code) resolved.set(normalizeRegionText(name), code)
        } catch {
          // Unsupported/invalid region codes are absent from the alias index.
        }
      }
    }
  }
  regionAliases = resolved
  return resolved
}

function normalizeRegionText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('und').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}
