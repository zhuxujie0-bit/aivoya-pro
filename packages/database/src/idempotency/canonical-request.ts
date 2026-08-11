import { createHash } from 'node:crypto'

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function canonicalValueHash(value: unknown): string {
  return sha256(canonicalJson(value))
}

export function canonicalRequestHash(input: {
  method: string
  routeTemplate: string
  contentType: string
  body: unknown
}): string {
  return sha256([
    input.method.toUpperCase(),
    input.routeTemplate,
    input.contentType.toLowerCase().split(';', 1)[0]!.trim(),
    canonicalJson(input.body),
  ].join('\n'))
}
