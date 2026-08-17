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
