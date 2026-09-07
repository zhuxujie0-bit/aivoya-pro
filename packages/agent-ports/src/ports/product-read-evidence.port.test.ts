import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  computePortRequestFingerprint,
  createRecordedPortBackend,
  invokePort,
  portSideEffect,
  type PortCallContext,
} from '../port-contract.js'
import { productReadEvidencePort, type ProductReadEvidenceRequest } from './product-read-evidence.port.js'

const TENANT = '11111111-1111-4111-8111-111111111111'

function context(overrides: Partial<PortCallContext> = {}): PortCallContext {
  return {
    tenantId: TENANT,
    requestId: 'req-1',
    skillRunId: 'skill-run-1',
    workflowRunId: 'workflow-run-1',
    idempotencyKey: 'idem-1',
    asOf: '2026-08-17T00:00:00.000Z',
    signal: new AbortController().signal,
    allowExternalSideEffects: false,
    ...overrides,
  }
}

const request: ProductReadEvidenceRequest = {
  productId: 'product-1',
  knowledgeVersionId: 'kv-1',
}

const EXCERPT = 'Maximum operating pressure 16 bar.'

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function segment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ke-1',
    productFileId: 'pf-1',
    locatorType: 'PAGE',
    pageNumber: 4,
    excerpt: EXCERPT,
    // The honest digest, so every case but one exercises the happy path. Overriding `excerpt`
    // alone leaves this digest behind and breaks the binding, which is exactly the tamper case.
    excerptSha256: sha256(EXCERPT),
    confidence: 88,
    createdAt: '2026-08-10T00:00:00.000Z',
    ...overrides,
  }
}

async function read(rows: Record<string, unknown>[], ctx = context(), req = request) {
  const fingerprint = computePortRequestFingerprint(productReadEvidencePort, ctx, req)
  const backend = createRecordedPortBackend({
    [fingerprint]: { knowledge_version_id: 'kv-1', segments: rows },
  })
  return invokePort(productReadEvidencePort, ctx, req, backend)
}

describe('a collection response, not a single record', () => {
  it('is side-effect free per Owner tool-registry', () => {
    expect(portSideEffect('product.read-evidence')).toBe('none')
  })

  it('returns every segment and keeps store order stable', async () => {
    const result = await read([
      segment({ id: 'ke-1', pageNumber: 4 }),
      segment({ id: 'ke-2', pageNumber: 7 }),
    ])
    expect(result.response.segments.map((s) => s.segmentId)).toEqual(['ke-1', 'ke-2'])
  })

  it('accepts an empty result without inventing a segment', async () => {
    const result = await read([])
    expect(result.response.segments).toEqual([])
  })

  it('rejects a duplicate segment id rather than silently deduping', async () => {
    await expect(read([segment({ id: 'ke-1' }), segment({ id: 'ke-1' })]))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })
})

describe('the locator is a discriminated union, and the wrong members must not survive', () => {
  it('reads a PAGE locator', async () => {
    const result = await read([segment()])
    expect(result.response.segments[0]!.locator).toEqual({ type: 'PAGE', pageNumber: 4 })
  })

  it.each([
    ['PARAGRAPH', { paragraphNumber: 3 }, { type: 'PARAGRAPH', paragraphNumber: 3 }],
    ['TABLE', { tableNumber: 2 }, { type: 'TABLE', tableNumber: 2 }],
  ])('reads a %s locator without flattening its coordinate', async (locatorType, coordinates, expected) => {
    const result = await read([segment({ locatorType, pageNumber: undefined, ...coordinates })])
    expect(result.response.segments[0]!.locator).toEqual(expected)
  })

  it('reads a TEXT_RANGE locator', async () => {
    const result = await read([segment({
      locatorType: 'TEXT_RANGE', pageNumber: undefined, startOffset: 120, endOffset: 190,
    })])
    expect(result.response.segments[0]!.locator).toEqual({ type: 'TEXT_RANGE', startOffset: 120, endOffset: 190 })
  })

  it('reads a SHEET_CELL locator', async () => {
    const result = await read([segment({
      locatorType: 'SHEET_CELL', pageNumber: undefined, sheetName: 'Specs', cellRange: 'B2:B9',
    })])
    expect(result.response.segments[0]!.locator).toEqual({ type: 'SHEET_CELL', sheetName: 'Specs', cellRange: 'B2:B9' })
  })

  it('reads a WHOLE_FILE locator that carries no coordinates at all', async () => {
    const result = await read([segment({ locatorType: 'WHOLE_FILE', pageNumber: undefined })])
    expect(result.response.segments[0]!.locator).toEqual({ type: 'WHOLE_FILE' })
  })

  it.each([
    ['PAGE', { pageNumber: 9 }, { type: 'PAGE', pageNumber: 9 }],
    ['PARAGRAPH', { paragraphNumber: 3 }, { type: 'PARAGRAPH', paragraphNumber: 3 }],
    ['TABLE', { tableNumber: 2 }, { type: 'TABLE', tableNumber: 2 }],
    [
      'SHEET_CELL',
      { sheetName: 'Specs', cellRange: 'B2:B9' },
      { type: 'SHEET_CELL', sheetName: 'Specs', cellRange: 'B2:B9' },
    ],
  ])('wraps an archived %s locator without downgrading its inner coordinates', async (
    locatorType,
    coordinates,
    locator,
  ) => {
    const result = await read([segment({
      locatorType,
      pageNumber: undefined,
      archiveEntryPath: 'nested/source.bin',
      ...coordinates,
    })])
    expect(result.response.segments[0]!.locator).toEqual({
      type: 'ARCHIVE_ENTRY',
      path: 'nested/source.bin',
      locator,
    })
  })

  it.each(['../escape.pdf', 'nested\\source.pdf', 'nested//source.pdf', 'x'.repeat(513)])(
    'refuses unsafe archive member path %j',
    async (archiveEntryPath) => {
      await expect(read([segment({ archiveEntryPath })]))
        .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
    },
  )

  it('refuses a PAGE locator with no page number instead of defaulting to 1', async () => {
    await expect(read([segment({ pageNumber: undefined })]))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('drops coordinates that belong to a different locator variant', async () => {
    // The store keeps every coordinate column on one wide row, so a PAGE row can physically carry
    // a leftover startMs. The Agent must never see a locator carrying another variant's fields.
    const result = await read([segment({ startMs: 999, sheetName: 'Leftover' })])
    expect(result.response.segments[0]!.locator).toEqual({ type: 'PAGE', pageNumber: 4 })
  })

  it('refuses a locator type the store does not define', async () => {
    await expect(read([segment({ locatorType: 'SHEET_ROW' })]))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })
})

describe('confidence units', () => {
  it('converts the store integer scale to the 0..1 ratio the rest of the contract uses', async () => {
    // KnowledgeEvidence.confidence is `Int` in Postgres, while every other confidence in the
    // agent contracts is a 0..1 number. Converting once here is the whole reason this port exists.
    const result = await read([segment({ confidence: 88 })])
    expect(result.response.segments[0]!.confidence).toBe(0.88)
  })

  it('refuses a confidence outside the integer scale rather than clamping it', async () => {
    await expect(read([segment({ confidence: 140 })]))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('refuses a fractional confidence, which would mean the store changed units', async () => {
    await expect(read([segment({ confidence: 0.88 })]))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })
})

describe('content addressing is checked, not trusted', () => {
  it('refuses an excerpt whose recorded hash is not a sha256', async () => {
    await expect(read([segment({ excerptSha256: 'nope' })]))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('refuses a segment whose excerpt does not hash to its recorded digest', async () => {
    // Tamper detection has to happen at the boundary; downstream only ever sees the digest.
    await expect(read([segment({ excerpt: 'Different text entirely.' })]))
      .rejects.toMatchObject({ code: 'PORT_EVIDENCE_TAMPERED' })
  })
})

describe('fail-closed', () => {
  it('refuses a payload answering a different knowledge version', async () => {
    const ctx = context()
    const fingerprint = computePortRequestFingerprint(productReadEvidencePort, ctx, request)
    const backend = createRecordedPortBackend({
      [fingerprint]: { knowledge_version_id: 'kv-OTHER', segments: [segment()] },
    })
    await expect(invokePort(productReadEvidencePort, ctx, request, backend))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('refuses a payload carrying another tenant', async () => {
    const ctx = context()
    const fingerprint = computePortRequestFingerprint(productReadEvidencePort, ctx, request)
    const backend = createRecordedPortBackend({
      [fingerprint]: {
        knowledge_version_id: 'kv-1',
        tenant_id: '99999999-9999-4999-8999-999999999999',
        segments: [segment()],
      },
    })
    await expect(invokePort(productReadEvidencePort, ctx, request, backend))
      .rejects.toMatchObject({ code: 'PORT_TENANT_MISMATCH' })
  })
})
