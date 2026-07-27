import { beforeEach, describe, expect, it, vi } from 'vitest'

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  withScope: vi.fn((callback: (scope: { setExtras(value: Record<string, unknown>): void }) => void) => {
    callback({ setExtras: sentry.setExtras })
  }),
  setExtras: vi.fn(),
  captureException: vi.fn(),
  flush: vi.fn(async () => true),
}))

vi.mock('@sentry/node', () => sentry)

import { createSentryErrorReporter } from './sentry-error-reporter.js'

describe('SentryErrorReporter', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sentry.flush.mockResolvedValue(true)
  })

  it('initializes without default PII and sanitizes the outgoing event', () => {
    createSentryErrorReporter({
      dsn: 'https://public@example.invalid/1',
      environment: 'production',
      release: 'sha',
    })

    expect(sentry.init).toHaveBeenCalledWith(expect.objectContaining({
      sendDefaultPii: false,
      tracesSampleRate: 0.05,
    }))
    const options = sentry.init.mock.calls[0]![0]
    const event = options.beforeSend({
      request: { headers: { authorization: 'Bearer request-secret' } },
      user: { email: 'private@example.invalid' },
      message: 'password=message-secret',
      exception: { values: [{ value: 'Bearer exception-secret' }] },
      extra: {
        requestId: 'req-1',
        body: 'private body',
        error: { message: 'apiKey=provider-secret' },
      },
    })

    expect(event.request).toBeUndefined()
    expect(event.user).toBeUndefined()
    expect(JSON.stringify(event)).not.toMatch(
      /request-secret|private@example|message-secret|exception-secret|private body|provider-secret/,
    )
    expect(event.extra).toMatchObject({ requestId: 'req-1' })
  })

  it('rebuilds nested exception frames from safe coordinates only', () => {
    createSentryErrorReporter({
      dsn: 'https://public@example.invalid/1',
      environment: 'production',
      release: 'sha',
    })
    const options = sentry.init.mock.calls[0]![0]

    const event = options.beforeSend({
      exception: {
        values: [{
          type: 'Error',
          value: 'authorization=Bearer exception-value-sentinel',
          mechanism: { type: 'generic', data: { token: 'mechanism-sentinel' } },
          stacktrace: {
            frames: [{
              filename: 'src/safe-file.ts',
              function: 'safeFunction',
              lineno: 42,
              colno: 7,
              vars: { password: 'frame-vars-sentinel' },
              context_line: 'const token = "context-line-sentinel"',
              pre_context: ['pre-context-sentinel'],
              post_context: ['post-context-sentinel'],
              abs_path: '/private/abs-path-sentinel',
              module_metadata: { secret: 'module-metadata-sentinel' },
              nested: { token: 'unknown-nested-sentinel' },
            }],
          },
          nested: { password: 'exception-nested-sentinel' },
        }],
      },
    })

    expect(event.exception).toEqual({
      values: [{
        type: 'Error',
        value: 'authorization=[REDACTED]',
        stacktrace: {
          frames: [{
            filename: 'src/safe-file.ts',
            function: 'safeFunction',
            lineno: 42,
            colno: 7,
          }],
        },
      }],
    })
    expect(JSON.stringify(event)).not.toMatch(
      /mechanism-sentinel|frame-vars-sentinel|context-line-sentinel|pre-context-sentinel|post-context-sentinel|abs-path-sentinel|module-metadata-sentinel|unknown-nested-sentinel|exception-nested-sentinel|exception-value-sentinel/,
    )
  })

  it('sanitizes capture context and the captured error', () => {
    const reporter = createSentryErrorReporter({
      dsn: 'https://public@example.invalid/1',
      environment: 'test',
      release: 'sha',
    })

    reporter.capture(new Error('authorization=Bearer captured-secret'), {
      requestId: 'req-1',
      body: 'private body',
      code: 'E_INTERNAL',
    })

    expect(sentry.setExtras).toHaveBeenCalledWith({ requestId: 'req-1', code: 'E_INTERNAL' })
    expect(JSON.stringify(sentry.captureException.mock.calls[0])).not.toContain('captured-secret')
  })

  it('caps flushes at two seconds', async () => {
    const reporter = createSentryErrorReporter({
      dsn: 'https://public@example.invalid/1',
      environment: 'test',
      release: 'sha',
    })

    await reporter.flush(9_000)

    expect(sentry.flush).toHaveBeenCalledWith(2_000)
  })
})
