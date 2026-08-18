import { computeAgentCanonicalFingerprint } from '@aivoya/contracts'
import { z } from 'zod'

/**
 * Agent-facing capability ids.
 *
 * These mirror `packages/agent-contracts/contracts/tool-registry.json` verbatim. The registry is
 * Owner-defined, so this list is a projection of it and never a place to invent new capabilities —
 * `port-contract.test.ts` asserts both directions of that equality.
 */
export const PORT_IDS = [
  'product.read-evidence',
  'product.write-profile',
  'market.research',
  'market.read-signals',
  'buyer.search',
  'buyer.verify-company',
  'buyer.enrich-contact',
  'evidence.read',
  'evidence.normalize',
  'lead.read',
  'lead.write-score',
  'content.generate',
  'content.revise',
  'review.open',
  'review.read-decision',
  'outreach.schedule',
  'outreach.send',
  'outreach.read-health',
  'inbox.read',
  'analytics.read-outcomes',
  'analytics.write-proposal',
] as const

export type PortId = (typeof PORT_IDS)[number]

export type PortSideEffect = 'none' | 'internal_write' | 'external'

const PORT_SIDE_EFFECTS: Readonly<Record<PortId, PortSideEffect>> = {
  'product.read-evidence': 'none',
  'product.write-profile': 'internal_write',
  'market.research': 'none',
  'market.read-signals': 'none',
  'buyer.search': 'internal_write',
  'buyer.verify-company': 'internal_write',
  'buyer.enrich-contact': 'internal_write',
  'evidence.read': 'none',
  'evidence.normalize': 'internal_write',
  'lead.read': 'none',
  'lead.write-score': 'internal_write',
  'content.generate': 'internal_write',
  'content.revise': 'internal_write',
  'review.open': 'internal_write',
  'review.read-decision': 'none',
  'outreach.schedule': 'internal_write',
  'outreach.send': 'external',
  'outreach.read-health': 'none',
  'inbox.read': 'none',
  'analytics.read-outcomes': 'none',
  'analytics.write-proposal': 'internal_write',
}

export function portSideEffect(portId: PortId): PortSideEffect {
  return PORT_SIDE_EFFECTS[portId]
}

export type PortErrorCode =
  | 'PORT_ABORTED'
  /** Generated content exceeded the word budget the request declared. */
  | 'PORT_CONTENT_BUDGET_EXCEEDED'
  /** Generated content asserted a claim outside the approved set. */
  | 'PORT_CONTENT_CLAIM_NOT_APPROVED'
  | 'PORT_EVIDENCE_TAMPERED'
  | 'PORT_FIXTURE_NOT_FOUND'
  | 'PORT_FIXTURE_NOT_PROVIDER_SHAPED'
  | 'PORT_IDEMPOTENCY_CONFLICT'
  | 'PORT_INPUT_REJECTED'
  | 'PORT_INVALID_RESPONSE'
  | 'PORT_NOT_CONFIGURED'
  | 'PORT_SIDE_EFFECT_FORBIDDEN'
  | 'PORT_TENANT_MISMATCH'
  | 'PORT_THROTTLED'
  | 'PORT_TIMEOUT'
  | 'PORT_UNAUTHORIZED'
  | 'PORT_UNAVAILABLE'

/**
 * A port failure carries a code, a retry decision and the port it came from — and nothing else.
 * No raw provider payload, no response body, no credential ever reaches the Agent through an error.
 */
export class PortError extends Error {
  constructor(
    readonly code: PortErrorCode,
    readonly retryable: boolean,
    readonly portId: PortId,
  ) {
    super(code)
    this.name = 'PortError'
  }
}

/**
 * Everything a port call needs in order to stay tenant-safe and replayable.
 *
 * `asOf` is supplied by the caller rather than read from the clock: identical inputs must produce
 * identical fingerprints on replay, so a port may never observe wall-clock time.
 */
export interface PortCallContext {
  readonly tenantId: string
  readonly requestId: string
  readonly skillRunId: string
  readonly workflowRunId: string
  readonly idempotencyKey: string
  readonly asOf: string
  readonly signal: AbortSignal
  /** External side effects are refused unless the run explicitly opts in. Default is off. */
  readonly allowExternalSideEffects: boolean
  readonly entityId?: string
}

/**
 * The frozen field contract for one capability: how the Agent asks, and how a raw provider
 * response becomes a normalized domain value. The Agent sees only these types — never a vendor
 * name, never a raw payload, never a credential.
 */
export interface PortDefinition<TRequest, TResponse> {
  readonly portId: PortId
  readonly requestVersion: string
  readonly responseVersion: string
  /** What the Agent must build. Enforced on every call, not merely documented. */
  readonly requestSchema: z.ZodType<TRequest>
  /** The normalized domain value the Agent receives. Never the raw provider payload. */
  readonly responseSchema: z.ZodType<TResponse>
  /**
   * The request is passed back in because a raw payload is not always self-describing. A send
   * response, for instance, only says which vendor produced it by accident of shape; the channel
   * is already known from the request, and guessing it from the payload would be both fragile and
   * unnecessary.
   */
  parseResponse(raw: Record<string, unknown>, request: TRequest): TResponse
}

export function definePort<TRequest, TResponse>(
  definition: PortDefinition<TRequest, TResponse>,
): PortDefinition<TRequest, TResponse> {
  return definition
}

/**
 * The generic-free view of a port, so a heterogeneous registry of ports can be typed without `any`.
 * Every `PortDefinition<TRequest, TResponse>` satisfies it structurally.
 */
export interface PortContractSummary {
  readonly portId: PortId
  readonly requestVersion: string
  readonly responseVersion: string
  readonly requestSchema: unknown
  readonly responseSchema: unknown
}

/**
 * A structural hash of the field contract: port id, both versions, and the full JSON Schema of the
 * request and normalized response.
 *
 * This is what "frozen" means here. Adding a field, making one optional, widening an enum, or
 * loosening `additionalProperties` all change the hash, so a silent contract drift turns into a
 * failing test instead of a surprise once eight Agent branches are already built on it.
 */
export function computePortContractFingerprint(port: PortContractSummary): string {
  return computeAgentCanonicalFingerprint({
    portId: port.portId,
    requestVersion: port.requestVersion,
    responseVersion: port.responseVersion,
    request: z.toJSONSchema(port.requestSchema as z.ZodType),
    response: z.toJSONSchema(port.responseSchema as z.ZodType),
  })
}

export interface PortResponseEnvelope<TResponse> {
  readonly portId: PortId
  readonly requestFingerprint: string
  readonly response: TResponse
  /** Which implementation served the call: `fake`, `recorded`, or a live adapter key. */
  readonly providerKey: string
  readonly observedAt: string
}

export interface PortBackend {
  readonly providerKey: string
  /**
   * The request is passed alongside its fingerprint because the two backend families need
   * different things: a `recorded` backend looks the answer up by fingerprint and ignores the
   * request, while a generating `fake` derives the answer from the request and ignores the
   * fingerprint. Handing over only the fingerprint would make the second kind impossible to write
   * without a side channel.
   */
  fetch(
    requestFingerprint: string,
    portId: PortId,
    request: unknown,
  ): Promise<Record<string, unknown> | undefined>
}

/**
 * The fingerprint binds a call to its port, its tenant and its `asOf`.
 *
 * `idempotencyKey` is deliberately excluded: a retry of the same logical request must resolve to
 * the same recorded response, and the key changes per attempt.
 */
export function computePortRequestFingerprint<TRequest, TResponse>(
  port: PortDefinition<TRequest, TResponse>,
  context: PortCallContext,
  request: TRequest,
): string {
  return computeAgentCanonicalFingerprint({
    portId: port.portId,
    requestVersion: port.requestVersion,
    tenantId: context.tenantId,
    asOf: context.asOf,
    request,
  })
}

/**
 * Field names that only ever exist on OUR side of the boundary. A fixture carrying them is not a
 * simulated provider response — it is the Agent's own artifact handed back to it, which would let a
 * binder pass every test without doing any work.
 *
 * Note what is NOT here: `status`, `id`, `error`, `code`. Real providers use those constantly, and
 * forbidding them would reject legitimate fixtures.
 */
const AGENT_ARTIFACT_KEYS: ReadonlySet<string> = new Set([
  'evidence_refs', 'evidenceRefs',
  'skill_run_id', 'skillRunId',
  'workflow_run_id', 'workflowRunId',
  'artifact_id', 'artifactId',
  'domain_mutations', 'domainMutations',
  'next_handoffs', 'nextHandoffs',
  'idempotency_fingerprint', 'idempotencyFingerprint',
  'content_fingerprint', 'contentFingerprint',
  'native_fingerprint', 'nativeFingerprint',
])

const TENANT_KEYS: ReadonlySet<string> = new Set(['tenant_id', 'tenantId'])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function findAgentArtifactKey(value: unknown, seen: Set<object>): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const hit = findAgentArtifactKey(entry, seen)
      if (hit) return hit
    }
    return undefined
  }
  if (!isPlainRecord(value) || seen.has(value)) return undefined
  seen.add(value)
  for (const [key, entry] of Object.entries(value)) {
    if (AGENT_ARTIFACT_KEYS.has(key)) return key
    const hit = findAgentArtifactKey(entry, seen)
    if (hit) return hit
  }
  return undefined
}

function findForeignTenant(value: unknown, tenantId: string, seen: Set<object>): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const hit = findForeignTenant(entry, tenantId, seen)
      if (hit) return hit
    }
    return undefined
  }
  if (!isPlainRecord(value) || seen.has(value)) return undefined
  seen.add(value)
  for (const [key, entry] of Object.entries(value)) {
    if (TENANT_KEYS.has(key) && typeof entry === 'string' && entry !== tenantId) return entry
    const hit = findForeignTenant(entry, tenantId, seen)
    if (hit) return hit
  }
  return undefined
}

/**
 * Replays recorded provider responses, keyed by request fingerprint.
 *
 * Keying on the fingerprint rather than on a fixture id is the point: the Agent only gets a
 * response if it actually built the right request. A skill that skips request construction — the
 * classic binder shape — resolves nothing and fails closed.
 */
export function createRecordedPortBackend(
  fixturesByRequestFingerprint: Readonly<Record<string, Record<string, unknown>>>,
): PortBackend {
  const fixtures = new Map(Object.entries(fixturesByRequestFingerprint))
  return {
    providerKey: 'recorded',
    fetch: (requestFingerprint) => Promise.resolve(fixtures.get(requestFingerprint)),
  }
}

export async function invokePort<TRequest, TResponse>(
  port: PortDefinition<TRequest, TResponse>,
  context: PortCallContext,
  request: TRequest,
  backend: PortBackend,
): Promise<PortResponseEnvelope<TResponse>> {
  if (context.signal.aborted) {
    throw new PortError('PORT_ABORTED', false, port.portId)
  }
  if (portSideEffect(port.portId) === 'external' && !context.allowExternalSideEffects) {
    throw new PortError('PORT_SIDE_EFFECT_FORBIDDEN', false, port.portId)
  }
  if (!port.requestSchema.safeParse(request).success) {
    throw new PortError('PORT_INPUT_REJECTED', false, port.portId)
  }

  const requestFingerprint = computePortRequestFingerprint(port, context, request)
  const raw = await backend.fetch(requestFingerprint, port.portId, request)
  if (raw === undefined) {
    throw new PortError('PORT_FIXTURE_NOT_FOUND', false, port.portId)
  }
  if (findAgentArtifactKey(raw, new Set())) {
    throw new PortError('PORT_FIXTURE_NOT_PROVIDER_SHAPED', false, port.portId)
  }
  if (findForeignTenant(raw, context.tenantId, new Set())) {
    throw new PortError('PORT_TENANT_MISMATCH', false, port.portId)
  }

  const parsed = port.responseSchema.safeParse(port.parseResponse(raw, request))
  if (!parsed.success) {
    // The parser produced something outside the frozen response contract. Fail rather than hand the
    // Agent a value its own contract says cannot exist.
    throw new PortError('PORT_INVALID_RESPONSE', false, port.portId)
  }

  return {
    portId: port.portId,
    requestFingerprint,
    response: parsed.data,
    providerKey: backend.providerKey,
    observedAt: context.asOf,
  }
}
