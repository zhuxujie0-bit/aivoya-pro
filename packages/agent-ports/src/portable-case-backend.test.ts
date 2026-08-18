import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
  PortError,
  computePortRequestFingerprint,
  definePort,
  invokePort,
  type PortCallContext,
} from './port-contract.js'
import { createPortableCaseBackend, type ProviderFixtureReader } from './portable-case-backend.js'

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

const port = definePort({
  portId: 'evidence.read',
  requestVersion: 'evidence.read/request/1',
  responseVersion: 'evidence.read/response/1',
  requestSchema: z.object({ evidenceId: z.string().min(1) }).strict(),
  responseSchema: z.object({ facts: z.array(z.string()) }).strict(),
  parseResponse: (raw) => {
    const record = raw as { normalized_facts?: unknown }
    if (!Array.isArray(record.normalized_facts)) {
      throw new PortError('PORT_INVALID_RESPONSE', false, 'evidence.read')
    }
    return { facts: record.normalized_facts.map(String) }
  },
})

const request = { evidenceId: 'ev-1' }

describe('portable case backend', () => {
  it('looks the fixture up by request fingerprint, not by a hand-picked id', async () => {
    const fingerprint = computePortRequestFingerprint(port, context(), request)
    const readProviderFixture = vi.fn(async () => ({ normalized_facts: ['hs_code:8481'] }))
    const reader: ProviderFixtureReader = { readProviderFixture }

    const response = await invokePort(port, context(), request, createPortableCaseBackend(reader))

    expect(readProviderFixture).toHaveBeenCalledExactlyOnceWith(fingerprint)
    expect(response.response.facts).toEqual(['hs_code:8481'])
    expect(response.providerKey).toBe('portable-case')
  })

  it('translates a missing fixture into a typed fail-closed port error', async () => {
    const reader: ProviderFixtureReader = {
      readProviderFixture: async () => {
        throw new Error('unknown provider fixture 0f0f')
      },
    }

    await expect(invokePort(port, context(), request, createPortableCaseBackend(reader)))
      .rejects.toMatchObject({ code: 'PORT_FIXTURE_NOT_FOUND', retryable: false })
  })

  it('never leaks the underlying reader error message to the Agent', async () => {
    const reader: ProviderFixtureReader = {
      readProviderFixture: async () => {
        throw new Error('postgres://user:hunter2@db.internal/aivoya connection refused')
      },
    }

    const error = await invokePort(port, context(), request, createPortableCaseBackend(reader))
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(PortError)
    expect((error as PortError).message).toBe('PORT_FIXTURE_NOT_FOUND')
    expect(JSON.stringify(error)).not.toContain('hunter2')
  })

  it('keeps a non-Error throw from escaping as-is', async () => {
    const reader: ProviderFixtureReader = {
      readProviderFixture: async () => {
        throw 'raw provider body: {"access_token":"REDACTED"}'
      },
    }

    await expect(invokePort(port, context(), request, createPortableCaseBackend(reader)))
      .rejects.toBeInstanceOf(PortError)
  })
})
