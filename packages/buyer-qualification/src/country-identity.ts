const REGION_LOCALES = ['en', 'zh-Hans', 'zh-Hant'] as const
const REGION_STYLES = ['long', 'short', 'narrow'] as const

/**
 * Official-name prefixes that carry no identity of their own. "Islamic Republic
 * of Iran" is Iran; "United States Minor Outlying Islands" is not the United
 * States, and is safe here because it starts with none of these. The remainder
 * after stripping must still match a country name exactly — nothing is matched
 * by substring, so this widens the index without loosening it.
 */
const OFFICIAL_PREFIXES = [
  'republic of',
  'islamic republic of',
  'people s republic of',
  'democratic republic of',
  'democratic people s republic of',
  'united republic of',
  'federal republic of',
  'federative republic of',
  'bolivarian republic of',
  'plurinational state of',
  'kingdom of',
  'united kingdom of',
  'state of',
  'commonwealth of',
  'federation of',
  'principality of',
  'sultanate of',
  'grand duchy of',
] as const

/**
 * ISO 3166-1 alpha-3 codes and everyday alternates the platform does not know.
 * `Intl.DisplayNames` rejects three-letter region subtags outright and never
 * produces "USA", so these have to be stated.
 *
 * **This table is deliberately partial** — it covers the economies this product
 * actually targets. That is safe rather than sloppy because an unrecognized name
 * resolves to `unknown`, which makes Guanlan stop with
 * `COUNTRY_IDENTITY_UNRESOLVED`. A missing row can only cause the plan to stop
 * too often; it can never let an excluded market through. Add rows as needed.
 */
const EXPLICIT_ALIASES: Readonly<Record<string, string>> = {
  usa: 'US', 'united states of america': 'US', america: 'US',
  gbr: 'GB', britain: 'GB', 'great britain': 'GB', england: 'GB',
  chn: 'CN', prc: 'CN', 'mainland china': 'CN',
  deu: 'DE', ger: 'DE', fra: 'FR', ita: 'IT', esp: 'ES', nld: 'NL', bel: 'BE',
  che: 'CH', aut: 'AT', swe: 'SE', nor: 'NO', dnk: 'DK', fin: 'FI', pol: 'PL',
  prt: 'PT', irl: 'IE', grc: 'GR', cze: 'CZ', hun: 'HU', rou: 'RO', tur: 'TR',
  rus: 'RU', ukr: 'UA', jpn: 'JP', kor: 'KR', ind: 'IN', idn: 'ID', tha: 'TH',
  vnm: 'VN', mys: 'MY', sgp: 'SG', phl: 'PH', aus: 'AU', nzl: 'NZ', can: 'CA',
  mex: 'MX', bra: 'BR', arg: 'AR', chl: 'CL', col: 'CO', per: 'PE', zaf: 'ZA',
  egy: 'EG', nga: 'NG', ken: 'KE', mar: 'MA', sau: 'SA', are: 'AE', isr: 'IL',
  irn: 'IR', pak: 'PK', bgd: 'BD', lka: 'LK', twn: 'TW', hkg: 'HK', mac: 'MO',
}

let regionAliases: Map<string, string> | undefined
let codeIndex: Set<string> | undefined

/** Resolve ISO alpha-2/alpha-3 codes, platform region names, and official long forms to one country identity. */
export function sameCountry(left: string, right: string): boolean {
  const leftIdentity = countryIdentity(left)
  const rightIdentity = countryIdentity(right)
  if (leftIdentity && rightIdentity) return leftIdentity === rightIdentity
  const normalizedLeft = normalizeRegionText(left)
  return Boolean(normalizedLeft) && normalizedLeft === normalizeRegionText(right)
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
 * Guanlan calls this before compiling a search plan, and a name nobody can
 * resolve must not quietly pass as "not excluded" — that is exactly how a plan
 * ends up targeting a market the product profile forbids. So anything
 * unresolved returns `unknown` and the caller stops, rather than being treated
 * as a country that happens not to be on the list.
 */
export function evaluateCountryExclusions(
  targets: readonly string[],
  excluded: readonly string[],
): CountryExclusionScope {
  const unresolved = unique([...targets, ...excluded].filter((value) => countryIdentity(value) === undefined))
  if (unresolved.length > 0) return { status: 'unknown', values: unresolved }
  const hits = unique(targets.filter((target) => excluded.some((entry) => sameCountry(target, entry))))
  if (hits.length > 0) return { status: 'excluded', values: hits }
  return { status: 'ok', values: [] }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function countryIdentity(value: string): string | undefined {
  const normalized = normalizeRegionText(value)
  if (!normalized) return undefined

  // Name lookup comes first so that an alternate two-letter code canonicalizes
  // rather than standing in for itself: "UK" is a real alternate for GB, and
  // returning "UK" as its own identity is what made GB and UK compare unequal.
  const byName = aliases().get(normalized) ?? EXPLICIT_ALIASES[normalized]
  if (byName) return byName

  for (const prefix of OFFICIAL_PREFIXES) {
    if (!normalized.startsWith(`${prefix} `)) continue
    const remainder = normalized.slice(prefix.length + 1)
    const stripped = aliases().get(remainder) ?? EXPLICIT_ALIASES[remainder]
    if (stripped) return stripped
  }

  // A bare two-letter code is only an identity if it names a region the
  // platform knows. "ZZ" parses as a code and is not a country.
  const code = value.trim().toUpperCase()
  return /^[A-Z]{2}$/.test(code) && knownCodes().has(code) ? code : undefined
}

function knownCodes(): Set<string> {
  if (!codeIndex) codeIndex = new Set(aliases().values())
  return codeIndex
}

function aliases(): Map<string, string> {
  if (regionAliases) return regionAliases
  const resolved = new Map<string, string>()
  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second)
      for (const locale of REGION_LOCALES) {
        for (const style of REGION_STYLES) {
          try {
            // The short and narrow styles are what supply everyday alternates:
            // GB is "United Kingdom" long and "UK" short, so including them is
            // what lets a profile say UK and a brief say GB.
            const name = new Intl.DisplayNames([locale], { type: 'region', style }).of(code)
            if (name && name !== code) resolved.set(normalizeRegionText(name), code)
          } catch {
            // Unsupported/invalid region codes are absent from the alias index.
          }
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
