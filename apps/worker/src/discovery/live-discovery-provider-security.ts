const CREDENTIAL_PARAMETER_NAMES = new Set([
  'accesskey',
  'accesskeyid',
  'apikey',
  'auth',
  'authorization',
  'clientsecret',
  'cookie',
  'credential',
  'credentials',
  'key',
  'password',
  'passwd',
  'privatekey',
  'secret',
  'secretkey',
  'session',
  'token',
])
const MAX_PERCENT_DECODE_PASSES = 3
const UTF8_DECODER = new TextDecoder()

export function isCredentialLikeParameter(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, '')
  return CREDENTIAL_PARAMETER_NAMES.has(normalized)
    || normalized.endsWith('apikey')
    || normalized.endsWith('token')
    || normalized.endsWith('apisecret')
}

export function containsEncodedSecret(value: unknown, secret: string): boolean {
  if (typeof value === 'string') return stringContainsEncodedSecret(value, secret, true)
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).includes(secret)
  }
  if (Array.isArray(value)) return value.some((item) => containsEncodedSecret(item, secret))
  if (!isPlainRecord(value)) return false
  return Object.entries(value).some(([key, item]) =>
    stringContainsEncodedSecret(key, secret, true) || containsEncodedSecret(item, secret))
}

export function urlContainsSecret(url: URL, secret: string): boolean {
  if (url.toString().includes(secret)) return true
  if (stringContainsEncodedSecret(url.hostname, secret, false)) return true
  if (stringContainsEncodedSecret(url.pathname, secret, false)) return true
  if (stringContainsEncodedSecret(url.hash, secret, false)) return true
  if (stringContainsEncodedSecret(url.search, secret, true)) return true
  return Array.from(url.searchParams).some(([key, value]) =>
    stringContainsEncodedSecret(key, secret, false)
    || stringContainsEncodedSecret(value, secret, false))
}

function stringContainsEncodedSecret(value: string, secret: string, decodeForm: boolean): boolean {
  if (value.includes(secret)) return true
  if (percentDecodedValueContainsSecret(value, secret)) return true
  return decodeForm && percentDecodedValueContainsSecret(value.replaceAll('+', ' '), secret)
}

function percentDecodedValueContainsSecret(value: string, secret: string): boolean {
  let candidate = value
  for (let pass = 0; pass < MAX_PERCENT_DECODE_PASSES; pass += 1) {
    const decoded = decodeValidPercentRuns(candidate)
    if (decoded.includes(secret)) return true
    if (decoded === candidate) return false
    candidate = decoded
  }
  return false
}

function decodeValidPercentRuns(value: string): string {
  return value.replace(/(?:%[0-9a-f]{2})+/giu, (encoded) => {
    const bytes: number[] = []
    for (let index = 0; index < encoded.length; index += 3) {
      bytes.push(Number.parseInt(encoded.slice(index + 1, index + 3), 16))
    }
    return UTF8_DECODER.decode(Uint8Array.from(bytes))
  })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
