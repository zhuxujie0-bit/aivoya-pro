export interface CanonicalCountryIdentity {
  readonly iso: string
  readonly enName: string
  readonly zhName: string
}

const countries = [
  ['DE', 'Germany', '德国', ['deutschland']],
  ['JP', 'Japan', '日本', []],
  ['US', 'United States', '美国', ['usa', 'united states of america', '美国合众国']],
  ['GB', 'United Kingdom', '英国', ['uk', 'great britain']],
  ['FR', 'France', '法国', []],
  ['IT', 'Italy', '意大利', []],
  ['ES', 'Spain', '西班牙', []],
  ['NL', 'Netherlands', '荷兰', ['the netherlands']],
  ['CA', 'Canada', '加拿大', []],
  ['MX', 'Mexico', '墨西哥', []],
  ['BR', 'Brazil', '巴西', []],
  ['IN', 'India', '印度', []],
  ['KR', 'South Korea', '韩国', ['republic of korea', 'korea, republic of']],
  ['AU', 'Australia', '澳大利亚', []],
  ['PL', 'Poland', '波兰', []],
  ['TR', 'Turkey', '土耳其', ['türkiye', 'turkiye']],
  ['VN', 'Vietnam', '越南', ['viet nam']],
  ['TH', 'Thailand', '泰国', []],
  ['ID', 'Indonesia', '印度尼西亚', []],
  ['RU', 'Russia', '俄罗斯', ['russian federation']],
  ['CH', 'Switzerland', '瑞士', []],
  ['SE', 'Sweden', '瑞典', []],
  ['BE', 'Belgium', '比利时', []],
  ['AT', 'Austria', '奥地利', []],
  ['AE', 'United Arab Emirates', '阿联酋', ['uae', '阿拉伯联合酋长国']],
  ['SA', 'Saudi Arabia', '沙特阿拉伯', []],
  ['ZA', 'South Africa', '南非', []],
  ['SG', 'Singapore', '新加坡', []],
  ['MY', 'Malaysia', '马来西亚', []],
] as const

const byIso = new Map<string, CanonicalCountryIdentity>()
const byAlias = new Map<string, CanonicalCountryIdentity>()
for (const [iso, enName, zhName, aliases] of countries) {
  const identity = Object.freeze({ iso, enName, zhName })
  byIso.set(iso, identity)
  for (const alias of [iso, enName, zhName, ...aliases]) byAlias.set(normalizeAlias(alias), identity)
}

export function normalizeCountryIdentity(value: string | null | undefined): CanonicalCountryIdentity | null {
  const normalized = normalizeAlias(value ?? '')
  return normalized ? byAlias.get(normalized) ?? null : null
}

export function countryDisplayName(iso: string, locale: 'zh' | 'en'): string {
  const identity = byIso.get(iso.trim().toUpperCase())
  if (!identity) return iso
  return locale === 'zh' ? identity.zhName : identity.enName
}

function normalizeAlias(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replaceAll('.', '').replace(/\s+/gu, ' ')
}
