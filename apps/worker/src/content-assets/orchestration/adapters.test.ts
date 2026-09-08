import { expect, test, vi } from 'vitest'

import {
  createAivoInternalImageGenerationPort,
  type AivoInternalImageClient,
} from './adapters.js'
import {
  PaidProviderSubmissionUnknownError,
  PaidProviderTerminalPersistError,
} from './paid-provider-stage.js'

const request = {
  inputMode: 'VISUAL_REFERENCE' as const,
  sourceProfileFingerprint: '1'.repeat(64),
  prompt: 'runtime-only R9 prompt',
  promptProfileVersion: 'visual-reference-image/2',
  references: Array.from({ length: 9 }, (_, index) => ({
    artifactId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    mimeType: 'image/png' as const,
    sha256: String(index + 1).repeat(64),
    bytes: Uint8Array.of(index + 1),
  })),
}

test('Aivo internal adapter forwards every gpt-image-2 edit reference', async () => {
  const submit = vi.fn(async () => ({ status: 'ACCEPTED' as const, operationId: 'aivo-internal-op-1' }))
  const client = clientFixture({ submit })
  const port = createAivoInternalImageGenerationPort({
    client,
    identity: {
      providerId: 'aivo-internal',
      modelId: 'gpt-image-2',
      modelVersion: '2026-08-24',
      profileVersion: 'r9/1',
      templateVersion: null,
      promptFingerprint: '2'.repeat(64),
    },
  })

  const result = await port.submit({
    request,
    requestKeyHash: '3'.repeat(64),
    idempotencyKey: '3'.repeat(64),
    signal: new AbortController().signal,
  })

  expect(result).toEqual({ status: 'ACCEPTED', operationId: 'aivo-internal-op-1' })
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    requestKeyHash: '3'.repeat(64),
    operation: 'product-image',
    model: 'gpt-image-2',
    quality: 'high',
    size: 'auto',
    n: 1,
    outputFormat: 'png',
    references: expect.arrayContaining([
      expect.objectContaining({ artifactId: request.references[0]!.artifactId }),
    ]),
  }))
  expect(JSON.stringify(result)).not.toContain(request.prompt)
})

test.each([1, 3, 5, 9])('Aivo internal adapter accepts %i canonical references', async (count) => {
  const port = createAivoInternalImageGenerationPort({
    client: clientFixture(),
    identity: {
      providerId: 'aivo-internal', modelId: 'gpt-image-2', modelVersion: '2026-08-24',
      profileVersion: 'r9/1', templateVersion: null, promptFingerprint: '2'.repeat(64),
    },
  })

  await expect(port.submit({
    request: { ...request, references: request.references.slice(0, count) },
    requestKeyHash: '3'.repeat(64),
    idempotencyKey: '3'.repeat(64),
    signal: new AbortController().signal,
  })).resolves.toMatchObject({ status: 'ACCEPTED' })
})

test('Aivo internal adapter uses request identity recovery and never claims safe resubmit on uncertainty', async () => {
  const recover = vi.fn(async () => ({ status: 'UNKNOWN' as const }))
  const port = createAivoInternalImageGenerationPort({
    client: clientFixture({ recover }),
    identity: {
      providerId: 'aivo-internal', modelId: 'gpt-image-2', modelVersion: '2026-08-24',
      profileVersion: 'r9/1', templateVersion: null, promptFingerprint: '2'.repeat(64),
    },
  })

  await expect(port.recover({
    requestKeyHash: '3'.repeat(64),
    idempotencyKey: '3'.repeat(64),
    signal: new AbortController().signal,
  })).resolves.toEqual({ status: 'UNKNOWN' })
  expect(recover).toHaveBeenCalledWith({ requestKeyHash: '3'.repeat(64) })
})

test('Aivo internal transport uncertainty is classified as submission unknown', async () => {
  const port = createAivoInternalImageGenerationPort({
    client: clientFixture({
      submit: vi.fn(async () => { throw new TypeError('socket reset after request write') }),
    }),
    identity: {
      providerId: 'aivo-internal', modelId: 'gpt-image-2', modelVersion: '2026-08-24',
      profileVersion: 'r9/1', templateVersion: null, promptFingerprint: '2'.repeat(64),
    },
  })

  await expect(port.submit({
    request,
    requestKeyHash: '3'.repeat(64),
    idempotencyKey: '3'.repeat(64),
    signal: new AbortController().signal,
  })).rejects.toBeInstanceOf(PaidProviderSubmissionUnknownError)
})

test('Aivo internal invalid materialized output raises the typed non-retryable persist failure', async () => {
  const port = createAivoInternalImageGenerationPort({
    client: clientFixture({
      materialize: async () => ({ bytes: Uint8Array.of(), mimeType: 'image/png' }),
    }),
    identity: {
      providerId: 'aivo-internal', modelId: 'gpt-image-2', modelVersion: '2026-08-24',
      profileVersion: 'r9/1', templateVersion: null, promptFingerprint: '2'.repeat(64),
    },
  })

  await expect(port.persist({
    output: { opaque: true },
    signal: new AbortController().signal,
  })).rejects.toMatchObject({
    code: 'AIVO_INTERNAL_IMAGE_OUTPUT_INVALID',
  })
  await expect(port.persist({
    output: { opaque: true },
    signal: new AbortController().signal,
  })).rejects.toBeInstanceOf(PaidProviderTerminalPersistError)
})

function clientFixture(overrides: Partial<AivoInternalImageClient> = {}): AivoInternalImageClient {
  return {
    submit: async () => ({ status: 'ACCEPTED', operationId: 'aivo-op' }),
    recover: async () => ({ status: 'UNKNOWN' }),
    poll: async () => ({ status: 'SUCCEEDED', output: { opaque: true } }),
    materialize: async () => ({ bytes: Uint8Array.of(137, 80, 78, 71), mimeType: 'image/png' }),
    ...overrides,
  }
}
