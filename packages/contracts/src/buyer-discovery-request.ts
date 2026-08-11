import { z } from 'zod'

const fingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/)
const dateTimeSchema = z.string().datetime({ offset: true })
const versionFingerprintSchema = z.object({
  version: z.string().trim().min(1).max(128),
  fingerprint: fingerprintSchema,
}).strict()

const secretKeys = new Set([
  'apikey',
  'authorization',
  'cookie',
  'credential',
  'credentials',
  'password',
  'privatekey',
  'secret',
  'session',
  'token',
])

const safeProviderPayloadSchema = z.json().superRefine((value, context) => {
  visitJson(value, [], (key, path) => {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, '')
    if (secretKeys.has(normalized) || normalized.endsWith('apikey') || normalized.endsWith('token')) {
      context.addIssue({
        code: 'custom',
        path,
        message: 'Provider request payloads cannot contain credentials',
      })
    }
  })
})

export const buyerDiscoveryProviderRequestSchema = z.object({
  providerId: z.enum(['importyeti', 'outscraper']),
  providerRequestId: z.string().trim().min(1).max(256),
  requestFingerprint: fingerprintSchema,
  requestedAt: dateTimeSchema,
  sourceConfidence: z.number().min(0).max(1),
  request: safeProviderPayloadSchema,
  sourceUri: z.string().url().max(2000).optional(),
  license: z.string().trim().min(1).max(4000).optional(),
}).strict()

export const buyerDiscoveryRequestPayloadSchema = z.object({
  schemaVersion: z.literal('buyer-discovery/request-v1'),
  tenantId: z.string().uuid(),
  requestedAt: dateTimeSchema,
  productProfile: versionFingerprintSchema,
  searchStrategy: versionFingerprintSchema,
  providerRequests: z.array(buyerDiscoveryProviderRequestSchema).min(1).max(20),
  tradeTimeline: z.object({
    additionWindowDays: z.number().int().positive().max(3650),
    inactivityThresholdDays: z.number().int().positive().max(3650),
  }).strict().optional(),
}).strict().superRefine((request, context) => {
  const identities = new Set<string>()
  request.providerRequests.forEach((providerRequest, index) => {
    const identity = `${providerRequest.providerId}\u0000${providerRequest.providerRequestId}`
    if (identities.has(identity)) {
      context.addIssue({
        code: 'custom',
        path: ['providerRequests', index],
        message: 'Provider request identities must be unique',
      })
    }
    identities.add(identity)
  })
})

export type BuyerDiscoveryProviderRequest = z.infer<typeof buyerDiscoveryProviderRequestSchema>
export type BuyerDiscoveryRequestPayload = z.infer<typeof buyerDiscoveryRequestPayloadSchema>

function visitJson(
  value: z.infer<ReturnType<typeof z.json>>,
  path: PropertyKey[],
  visitKey: (key: string, path: PropertyKey[]) => void,
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => visitJson(item, [...path, index], visitKey))
    return
  }
  if (value === null || typeof value !== 'object') return
  Object.entries(value).forEach(([key, child]) => {
    const childPath = [...path, key]
    visitKey(key, childPath)
    visitJson(child, childPath, visitKey)
  })
}
