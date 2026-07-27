import { HttpException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import type { ErrorReporter } from '@aivoya/observability'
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
})
