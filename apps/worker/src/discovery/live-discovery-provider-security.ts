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
  if (decode(value).includes(secret)) return true
  return decodeForm && decode(value.replaceAll('+', ' ')).includes(secret)
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
