import { HttpException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import type { ErrorReporter } from '@aivoya/observability'
import { AuthLoginAbuseHttpException } from '../auth/auth-login-abuse.exception.js'
import { ErrorReportingExceptionFilter } from './error-reporting-exception.filter.js'

function createHost() {
  const response = {}
  const request = {}
  return {
    response,
    host: {
      getArgByIndex: (index: number) => index === 1 ? response : request,
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    },
  }
}

describe('ErrorReportingExceptionFilter', () => {
  it.each([
    0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1,
  ])('rejects invalid Retry-After values at the shared exception constructor: %s', (retryAfterSeconds) => {
    expect(() => AuthLoginAbuseHttpException.retryLater(retryAfterSeconds)).toThrow(/retryAfterSeconds/)
    expect(() => AuthLoginAbuseHttpException.temporarilyUnavailable(retryAfterSeconds)).toThrow(/retryAfterSeconds/)
  })

  it('does not report expected 4xx responses', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const adapter = { reply: vi.fn(), isHeadersSent: vi.fn(() => false), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host } = createHost()

    filter.catch(new HttpException('missing', 404), host as never)

    expect(reporter.capture).not.toHaveBeenCalled()
    expect(adapter.reply).toHaveBeenCalledWith(expect.anything(), expect.anything(), 404)
  })

  it('reports unhandled 5xx responses with request context', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const adapter = { reply: vi.fn(), isHeadersSent: vi.fn(() => false), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host } = createHost()
    const error = new Error('failed')

    filter.catch(error, host as never)

    expect(reporter.capture).toHaveBeenCalledWith(error, expect.objectContaining({ code: 'HTTP_UNHANDLED_5XX' }))
    expect(adapter.reply).toHaveBeenCalledWith(expect.anything(), expect.anything(), 500)
  })

  it('preserves the HTTP response when the reporter fails', () => {
    const reporter: ErrorReporter = {
      capture: vi.fn(() => { throw new Error('reporter unavailable') }),
      flush: vi.fn(async () => true),
    }
    const adapter = { reply: vi.fn(), isHeadersSent: vi.fn(() => false), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host } = createHost()

    expect(() => filter.catch(new Error('request failed'), host as never)).not.toThrow()

    expect(adapter.reply).toHaveBeenCalledWith(expect.anything(), expect.anything(), 500)
  })

  it.each([
    [AuthLoginAbuseHttpException.retryLater(37), 429, { code: 'AUTH_LOGIN_RETRY_LATER' }],
    [AuthLoginAbuseHttpException.temporarilyUnavailable(11), 503, { code: 'AUTH_LOGIN_TEMPORARILY_UNAVAILABLE' }],
  ])('returns the exact auth abuse response and Retry-After header', (exception, status, body) => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const adapter = { reply: vi.fn(), setHeader: vi.fn(), isHeadersSent: vi.fn(() => false), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host, response } = createHost()

    filter.catch(exception, host as never)

    expect(adapter.setHeader).toHaveBeenCalledWith(response, 'Retry-After', String(exception.retryAfterSeconds))
    expect(adapter.reply).toHaveBeenCalledWith(response, body, status)
  })

  it('does not set Retry-After for invalid exception metadata', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const adapter = { reply: vi.fn(), setHeader: vi.fn(), isHeadersSent: vi.fn(() => false), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host } = createHost()
    const exception = AuthLoginAbuseHttpException.retryLater(1)
    Object.defineProperty(exception, 'retryAfterSeconds', { value: 0 })

    filter.catch(exception, host as never)

    expect(adapter.setHeader).not.toHaveBeenCalled()
    expect(adapter.reply).toHaveBeenCalledWith(expect.anything(), { code: 'AUTH_LOGIN_RETRY_LATER' }, 429)
  })

  it('reports typed 503 abuse responses through the existing 5xx reporter path', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const adapter = { reply: vi.fn(), setHeader: vi.fn(), isHeadersSent: vi.fn(() => false), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host } = createHost()
    const exception = AuthLoginAbuseHttpException.temporarilyUnavailable(11)

    filter.catch(exception, host as never)

    expect(reporter.capture).toHaveBeenCalledWith(exception, expect.objectContaining({ code: 'HTTP_UNHANDLED_5XX' }))
  })

  it('does not write Retry-After after headers are sent and still ends the response', () => {
    const reporter: ErrorReporter = { capture: vi.fn(), flush: vi.fn(async () => true) }
    const adapter = { reply: vi.fn(), setHeader: vi.fn(), isHeadersSent: vi.fn(() => true), end: vi.fn() }
    const filter = new ErrorReportingExceptionFilter(reporter, { httpAdapter: adapter } as never)
    const { host } = createHost()

    filter.catch(AuthLoginAbuseHttpException.temporarilyUnavailable(11), host as never)

    expect(adapter.setHeader).not.toHaveBeenCalled()
    expect(adapter.end).toHaveBeenCalledOnce()
    expect(adapter.reply).not.toHaveBeenCalled()
  })
})
