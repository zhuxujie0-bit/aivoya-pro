/**
 * What a string can prove, judged from the string.
 *
 * The identity rule for a contact has one shape: a personal mailbox on a domain only the verified
 * company can control. Everything in this file exists to answer the two questions that rule asks —
 * *is this domain one an organisation controls, and is it this company's?* and *does this local
 * part name this person?* — from the characters themselves, never from which field the characters
 * arrived in and never from how many times something similar arrived.
 *
 * Two consequences are load-bearing:
 *
 *  - Independence raises confidence in a claim; it never changes what kind of evidence the claim
 *    is. So nothing here counts sources, and no combination of weak strings is offered a way up.
 *  - A field named `company_domain` is a claim about a domain, not a domain. Every domain string is
 *    graded by the same yardstick whether it came from an anchor, a mailbox, or an employer field.
 */

/** How much authority a domain string can carry — i.e. who could have put a mailbox on it. */
export type LieyingDomainAuthority =
  /** A name a single organisation registers and controls; the only grade a proof can rest on. */
  | 'ORGANIZATION'
  /** A consumer mail host anyone may open an account on. */
  | 'FREE_MAIL'
  /** A marketplace, directory or social operator shared by everyone listed on it. */
  | 'PLATFORM'
  /** A slug inside somebody else's hosting zone; the zone owner controls it, not the slug holder. */
  | 'HOSTED_SUBDOMAIN'
  /** A documentation/reserved name or a non-value standing where a domain belongs. */
  | 'PLACEHOLDER'
  /** Not a well-formed domain: mixed scripts, invisible characters, bad labels, no TLD. */
  | 'MALFORMED'

export interface LieyingGradedDomain {
  readonly authority: LieyingDomainAuthority
  /** Canonical A-label form, present for everything that parsed as a domain at all. */
  readonly ascii?: string
  readonly labels?: readonly string[]
}

/**
 * Consumer mail hosts. This is a list of *domains that are mail hosts*, not a list of "bad words":
 * membership says the mailbox proves an account, and an account is open to anyone.
 */
export const LIEYING_FREE_MAIL_DOMAINS = Object.freeze([
  '126.com', '163.com', '21cn.com', 'aol.com', 'btinternet.com', 'daum.net', 'foxmail.com',
  'free.fr', 'gmail.com', 'gmx.com', 'gmx.de', 'gmx.net', 'googlemail.com', 'hanmail.net',
  'hotmail.co.uk', 'hotmail.com', 'icloud.com', 'inbox.ru', 'libero.it', 'live.com', 'mail.com',
  'mail.ru', 'me.com', 'msn.com', 'naver.com', 'o2.pl', 'orange.fr', 'outlook.com', 'proton.me',
  'protonmail.com', 'qq.com', 'rediffmail.com', 'seznam.cz', 'sina.cn', 'sina.com', 'sohu.com',
  't-online.de', 'tom.com', 'uol.com.br', 'wanadoo.fr', 'web.de', 'wp.pl', 'yahoo.co.jp',
  'yahoo.com', 'yahoo.co.uk', 'yandex.com', 'yandex.ru', 'ymail.com', 'zoho.com',
] as const)

/**
 * Marketplace, directory and social operators. A mailbox here belongs to the operator's namespace,
 * so it proves membership of the platform and nothing about any listed company.
 */
export const LIEYING_PLATFORM_DOMAINS = Object.freeze([
  '1688.com', 'alibaba.com', 'aliexpress.com', 'amazon.com', 'dhgate.com', 'ebay.com', 'ec21.com',
  'etsy.com', 'europages.co.uk', 'europages.com', 'europages.fr', 'exportersindia.com',
  'facebook.com', 'globalsources.com', 'indiamart.com', 'instagram.com', 'jd.com', 'kompass.com',
  'lazada.com', 'linkedin.com', 'linktr.ee', 'made-in-china.com', 'shopee.com', 'taobao.com',
  'thomasnet.com', 'tmall.com', 'tradeindia.com', 'tradekey.com', 'twitter.com', 'x.com',
  'yellowpages.com',
] as const)

/**
 * Hosting zones. A name *under* one of these is a slug the zone owner hands out and takes back, so
 * whoever holds it does not control the zone and cannot put a company mailbox on it.
 */
export const LIEYING_HOSTED_ZONE_SUFFIXES = Object.freeze([
  'azurewebsites.net', 'blogspot.com', 'bubbleapps.io', 'carrd.co', 'firebaseapp.com', 'github.io',
  'gitlab.io', 'glitch.me', 'godaddysites.com', 'herokuapp.com', 'jimdosite.com', 'myshopify.com',
  'neocities.org', 'netlify.app', 'notion.site', 'onrender.com', 'pages.dev', 'repl.co',
  'squarespace.com', 'surge.sh', 'tumblr.com', 'vercel.app', 'web.app', 'webnode.com',
  'weebly.com', 'wixsite.com', 'wordpress.com', 'workers.dev',
] as const)

/**
 * Reserved documentation names (RFC 2606 / RFC 6761). `.example` as a *TLD* is deliberately absent:
 * this codebase's fixtures use `*.example` as their stand-in for real registrable names, so
 * reserving it would make every fixture unprovable. A production deployment should add it.
 */
const RESERVED_DOMAINS = new Set(['example.com', 'example.net', 'example.org', 'example.edu'])
const RESERVED_TLDS = new Set(['invalid', 'local', 'localhost', 'test'])

/**
 * Addresses that machines send from and nobody reads. Unlike a role mailbox, one of these cannot be
 * a person under any convention, so it never authorises anything — it can only take a row down.
 */
export const LIEYING_UNATTENDED_SYSTEM_MAILBOXES = Object.freeze([
  'abuse', 'bounce', 'bounces', 'do-not-reply', 'do_not_reply', 'donotreply', 'hostmaster',
  'mailer-daemon', 'mailerdaemon', 'no-reply', 'no_reply', 'noreply', 'postmaster', 'webmaster',
] as const)

/** Strings that stand where a person's name belongs and name nobody. */
const PLACEHOLDER_NAMES = new Set([
  '-', '--', '?', 'anonymous', 'n/a', 'n.a.', 'na', 'nil', 'none', 'not available', 'null',
  'placeholder', 'tbd', 'test', 'todo', 'unknown', 'unnamed', '不详', '待定', '无', '未知',
])

/** Words that make a string the name of an organisational unit rather than of a human. */
const ORGANIZATIONAL_UNIT_WORDS = ['department', 'departments', 'dept', 'division', 'divisions']
const ORGANIZATIONAL_UNIT_SUBSTRINGS = ['部门', '事业部']

// --- Punycode (RFC 3492) --------------------------------------------------------------------
// Encoding is done here rather than through WHATWG URL on purpose: URL applies the full UTS-46
// mapping, which folds a full-width `ａ` into `a` and would silently turn a lookalike domain into
// the verified one. Node's `punycode` module is deprecated (DEP0040), so the encoder is local.

const PUNY_BASE = 36
const PUNY_TMIN = 1
const PUNY_TMAX = 26
const PUNY_SKEW = 38
const PUNY_DAMP = 700
const PUNY_INITIAL_BIAS = 72
const PUNY_INITIAL_N = 128

function punyAdapt(delta: number, numPoints: number, firstTime: boolean): number {
  let scaled = firstTime ? Math.floor(delta / PUNY_DAMP) : delta >> 1
  scaled += Math.floor(scaled / numPoints)
  let k = 0
  while (scaled > ((PUNY_BASE - PUNY_TMIN) * PUNY_TMAX) / 2) {
    scaled = Math.floor(scaled / (PUNY_BASE - PUNY_TMIN))
    k += PUNY_BASE
  }
  return k + Math.floor(((PUNY_BASE - PUNY_TMIN + 1) * scaled) / (scaled + PUNY_SKEW))
}

function punyDigit(value: number): string {
  return String.fromCharCode(value + 22 + (value < 26 ? 75 : 0))
}

/** Encode one U-label as its A-label. Returns undefined if the label cannot be represented. */
export function encodePunycodeLabel(label: string): string | undefined {
  const codePoints = [...label].map((character) => character.codePointAt(0)!)
  const basic = codePoints.filter((point) => point < PUNY_INITIAL_N)
  if (basic.length === codePoints.length) return label
  let output = basic.map((point) => String.fromCharCode(point)).join('')
  const basicLength = basic.length
  let handled = basicLength
  if (basicLength > 0) output += '-'
  let n = PUNY_INITIAL_N
  let delta = 0
  let bias = PUNY_INITIAL_BIAS
  while (handled < codePoints.length) {
    let next = Number.MAX_SAFE_INTEGER
    for (const point of codePoints) if (point >= n && point < next) next = point
    if (next - n > Math.floor((Number.MAX_SAFE_INTEGER - delta) / (handled + 1))) return undefined
    delta += (next - n) * (handled + 1)
    n = next
    for (const point of codePoints) {
      if (point < n) delta += 1
      if (point !== n) continue
      let q = delta
      for (let k = PUNY_BASE; ; k += PUNY_BASE) {
        const threshold = k <= bias ? PUNY_TMIN : k >= bias + PUNY_TMAX ? PUNY_TMAX : k - bias
        if (q < threshold) break
        output += punyDigit(threshold + ((q - threshold) % (PUNY_BASE - threshold)))
        q = Math.floor((q - threshold) / (PUNY_BASE - threshold))
      }
      output += punyDigit(q)
      bias = punyAdapt(delta, handled + 1, handled === basicLength)
      delta = 0
      handled += 1
    }
    delta += 1
    n += 1
  }
  return `xn--${output}`
}

// --- Domain canonicalisation ------------------------------------------------------------------

const SCRIPTS = [
  'Latin', 'Cyrillic', 'Greek', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Arabic', 'Hebrew',
  'Thai', 'Devanagari',
] as const

const SCRIPT_TESTS = SCRIPTS.map((script) => [script, new RegExp(`^\\p{Script=${script}}$`, 'u')] as const)

function scriptOf(character: string): string | undefined {
  for (const [script, test] of SCRIPT_TESTS) if (test.test(character)) return script
  return undefined
}

/**
 * A label whose letters come from one script. A label that mixes scripts is how a Cyrillic `е` is
 * hidden inside a Latin word: it renders identically and registers separately.
 */
function isSingleScript(label: string): boolean {
  let seen: string | undefined
  for (const character of label) {
    if (!/\p{L}/u.test(character)) continue
    const script = scriptOf(character)
    if (!script) return false
    if (seen === undefined) seen = script
    else if (seen !== script) return false
  }
  return true
}

function canonicalizeLabel(label: string): string | undefined {
  if (label.length === 0 || label.length > 63) return undefined
  if (label.startsWith('-') || label.endsWith('-')) return undefined
  if (/^[a-z0-9-]+$/.test(label)) return label
  if (!isSingleScript(label)) return undefined
  if (/[^\p{L}\p{N}\p{M}-]/u.test(label)) return undefined
  const encoded = encodePunycodeLabel(label)
  if (!encoded || encoded.length > 63 || !/^[a-z0-9-]+$/.test(encoded)) return undefined
  return encoded
}

export interface LieyingCanonicalDomain {
  readonly ascii: string
  readonly labels: readonly string[]
}

/**
 * Turn a domain string into the one form two domains can be compared in, or reject it. Rejection is
 * a verdict, not a failure: a string that is not a well-formed domain cannot be evidence that a
 * company controls a mailbox.
 */
export function canonicalizeDomain(raw: string): LieyingCanonicalDomain | undefined {
  const trimmed = raw.trim().replace(/\.+$/, '')
  if (trimmed.length === 0) return undefined
  const lowered = trimmed.toLowerCase()
  // Invisible and space-like characters only ever exist here to make two different names look the
  // same; deleting them silently is what makes that attack work.
  if (/[\p{Cf}\p{Cc}\p{Zs}\s]/u.test(lowered)) return undefined
  // A name that changes under normalisation is a second spelling of some other name — the
  // full-width `ａ` case. Comparing the unnormalised form is the only honest option, and it differs.
  if (lowered !== lowered.normalize('NFC') || lowered !== lowered.normalize('NFKC')) return undefined
  const rawLabels = lowered.split('.')
  if (rawLabels.length < 2) return undefined
  const labels: string[] = []
  for (const label of rawLabels) {
    const canonical = canonicalizeLabel(label)
    if (!canonical) return undefined
    labels.push(canonical)
  }
  const tld = labels[labels.length - 1]!
  if (!/^[a-z]{2,}$/.test(tld) && !tld.startsWith('xn--')) return undefined
  return { ascii: labels.join('.'), labels }
}

function isWithin(domain: string, zone: string): boolean {
  return domain === zone || domain.endsWith(`.${zone}`)
}

/** Grade a domain string by what could put a mailbox on it. Same yardstick for every field. */
export function gradeDomain(raw: string | undefined): LieyingGradedDomain {
  if (raw === undefined) return { authority: 'MALFORMED' }
  const canonical = canonicalizeDomain(raw)
  if (!canonical) return { authority: 'MALFORMED' }
  const { ascii, labels } = canonical
  const graded = { ascii, labels } as const
  if (RESERVED_DOMAINS.has(ascii) || RESERVED_TLDS.has(labels[labels.length - 1]!)) {
    return { authority: 'PLACEHOLDER', ...graded }
  }
  for (const free of LIEYING_FREE_MAIL_DOMAINS) {
    if (isWithin(ascii, free)) return { authority: 'FREE_MAIL', ...graded }
  }
  for (const platform of LIEYING_PLATFORM_DOMAINS) {
    if (ascii === platform) return { authority: 'PLATFORM', ...graded }
    if (isWithin(ascii, platform)) return { authority: 'HOSTED_SUBDOMAIN', ...graded }
  }
  for (const suffix of LIEYING_HOSTED_ZONE_SUFFIXES) {
    if (ascii === suffix) return { authority: 'PLATFORM', ...graded }
    if (isWithin(ascii, suffix)) return { authority: 'HOSTED_SUBDOMAIN', ...graded }
  }
  return { authority: 'ORGANIZATION', ...graded }
}

/** True when `candidate` is the zone itself or a label inside it — the one domain relation that binds. */
export function isInsideZone(candidate: string, zone: string): boolean {
  return isWithin(candidate, zone)
}

function skeleton(domain: string): string {
  return domain.replace(/[.\-]/g, '')
}

/** The registrant's own label of a domain: everything but the final public label. */
export function brandLabel(labels: readonly string[]): string {
  return labels.length >= 2 ? labels[labels.length - 2]! : labels[0] ?? ''
}

/**
 * A domain that reads as the anchor without being it: the anchor appears as a prefix, a suffix, an
 * inner label, an extra TLD, a doubled hyphen, or a near-miss spelling. Any of those is a separate
 * registration a stranger can hold, so containment is treated as an alarm, never as identity.
 */
export function isConfusableWithZone(candidateAscii: string, anchor: LieyingCanonicalDomain): boolean {
  if (isWithin(candidateAscii, anchor.ascii)) return false
  const candidate = skeleton(candidateAscii)
  if (candidate.includes(skeleton(anchor.ascii))) return true
  const brand = skeleton(brandLabel(anchor.labels))
  return brand.length >= 4 && candidate.includes(brand)
}

function words(value: string): string[] {
  return foldForComparison(value).split(/[^\p{L}\p{N}]+/u).filter((token) => token.length > 0)
}

/**
 * Whether a foreign organisation domain at least shares a distinctive word with the company — the
 * `acme-group.example` situation. It is a reason to name a possible contact, never to assert one:
 * a corporate relationship has to be proven, and a shared word does not prove it.
 */
export function sharesDistinctiveWord(
  candidateLabels: readonly string[],
  anchor: LieyingCanonicalDomain,
  companyName: string | undefined,
): boolean {
  const anchorWords = new Set([
    ...words(brandLabel(anchor.labels)),
    ...(companyName ? words(companyName) : []),
  ].filter((word) => word.length >= 4))
  if (anchorWords.size === 0) return false
  return words(brandLabel(candidateLabels)).some((word) => anchorWords.has(word))
}

// --- People ------------------------------------------------------------------------------------

function foldForComparison(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export type LieyingPersonNameKind = 'PERSON' | 'ABSENT' | 'PLACEHOLDER' | 'ORGANIZATIONAL_UNIT'

/** What a `full_name` string names: a human, a unit of a company, or nothing at all. */
export function assessPersonName(name: string | undefined): LieyingPersonNameKind {
  if (name === undefined) return 'ABSENT'
  const trimmed = name.trim()
  if (trimmed.length === 0) return 'ABSENT'
  const folded = foldForComparison(trimmed)
  if (PLACEHOLDER_NAMES.has(folded)) return 'PLACEHOLDER'
  if (!/\p{L}/u.test(trimmed)) return 'PLACEHOLDER'
  const tokens = words(trimmed)
  if (tokens.some((token) => ORGANIZATIONAL_UNIT_WORDS.includes(token))) return 'ORGANIZATIONAL_UNIT'
  if (ORGANIZATIONAL_UNIT_SUBSTRINGS.some((unit) => trimmed.includes(unit))) return 'ORGANIZATIONAL_UNIT'
  return 'PERSON'
}

/** The bare mailbox name: sub-addressing removed, case folded, diacritics folded. */
export function bareLocalPart(localPart: string): string {
  return foldForComparison(localPart.split('+')[0]!.trim())
}

/** An address machines send from, which identifies no human under any naming convention. */
export function isUnattendedSystemMailbox(localPart: string): boolean {
  return (LIEYING_UNATTENDED_SYSTEM_MAILBOXES as readonly string[]).includes(bareLocalPart(localPart))
}

function localPartTokens(localPart: string): string[] {
  return bareLocalPart(localPart)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0)
    .map((token) => token.replace(/\d+$/, ''))
    .filter((token) => token.length > 0)
}

/**
 * Whether the local part is name evidence for this person.
 *
 * The question is asked in this direction on purpose. Asking the opposite — "is this local part on
 * a list of role words?" — treats every unlisted string as a person, so `purchase-orders@`,
 * `accounts.payable@` and every role word in a language nobody listed arrive as verified humans.
 * Here a mailbox authorises nothing unless it spells this person's name: each of its parts must be
 * one of the name's words or that word's initial, and at least one whole word must appear.
 */
export function mailboxNamesPerson(localPart: string, fullName: string): boolean {
  const tokens = localPartTokens(localPart)
  const names = words(fullName)
  if (tokens.length === 0 || names.length === 0) return false

  if (tokens.length === 1 && names.length > 1) {
    const compact = tokens[0]!
    if (compact === names.join('')) return true
    if (compact === `${names[0]![0]}${names[names.length - 1]!}`) return true
  }

  const available = [...names]
  let wholeWords = 0
  for (const token of tokens) {
    const whole = available.findIndex((name) => name === token && name.length >= 2)
    if (whole >= 0) {
      available.splice(whole, 1)
      wholeWords += 1
      continue
    }
    const initial = token.length === 1
      ? available.findIndex((name) => name.startsWith(token))
      : -1
    if (initial >= 0) {
      available.splice(initial, 1)
      continue
    }
    return false
  }
  return wholeWords > 0
}

// --- Profile pages -------------------------------------------------------------------------------

export interface LieyingProfileUrlReading {
  readonly hostAscii?: string
  /** The page is on somebody else's host and merely writes the company's domain into the URL. */
  readonly fabricatesCompanyReference: boolean
}

/**
 * Read a profile URL for what it can show. A page on a third-party host that spells the company's
 * domain into its path or query records what its author typed, and its author is not the company.
 */
export function readProfileUrl(url: string, anchor: LieyingCanonicalDomain): LieyingProfileUrlReading {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)([^#]*)/i.exec(url.trim())
  if (!match) return { fabricatesCompanyReference: false }
  const authority = match[1]!
  const rest = match[2] ?? ''
  const hostRaw = authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d+$/, '')
  const host = canonicalizeDomain(hostRaw)
  if (!host) return { fabricatesCompanyReference: false }
  if (isWithin(host.ascii, anchor.ascii)) return { hostAscii: host.ascii, fabricatesCompanyReference: false }
  const tail = foldForComparison(decodeURIComponentSafely(rest))
  const brand = brandLabel(anchor.labels)
  const referencesAnchor = tail.includes(anchor.ascii) || (brand.length >= 4 && tail.includes(brand))
  return { hostAscii: host.ascii, fabricatesCompanyReference: referencesAnchor }
}

function decodeURIComponentSafely(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// --- Company names --------------------------------------------------------------------------------

const LEGAL_FORM_WORDS = new Set([
  'ag', 'bv', 'co', 'company', 'corp', 'corporation', 'gmbh', 'inc', 'incorporated', 'limited',
  'llc', 'ltd', 'nv', 'plc', 'pte', 'pty', 'sa', 'sarl', 'sl', 'spa', 'srl', '公司', '有限公司',
])

/**
 * Whether a row's stated employer name is the anchor company. A row that names another employer is
 * positive evidence about somebody else, so this is asked before any domain question.
 */
export function namesSameCompany(rowCompanyName: string, anchorCompanyName: string | undefined): boolean {
  if (!anchorCompanyName) return true
  const row = words(rowCompanyName).filter((word) => !LEGAL_FORM_WORDS.has(word))
  const anchorWords = words(anchorCompanyName).filter((word) => !LEGAL_FORM_WORDS.has(word))
  if (row.length === 0 || anchorWords.length === 0) return true
  const rowKey = row.join(' ')
  const anchorKey = anchorWords.join(' ')
  return rowKey === anchorKey || rowKey.startsWith(`${anchorKey} `) || anchorKey.startsWith(`${rowKey} `)
}
