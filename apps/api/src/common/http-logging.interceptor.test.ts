import { describe, expect, it, vi } from 'vitest'
import { firstValueFrom, of, throwError } from 'rxjs'
import { HttpLoggingInterceptor } from './http-logging.interceptor.js'

function context(statusCode = 200) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', route: { path: '/api/v1/me' } }),
      getResponse: () => ({ statusCode }),
    }),
  } as never
}

describe('HttpLoggingInterceptor', () => {
  it('logs one completion record', async () => {
    const info = vi.fn()
    const error = vi.fn()
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10)
    await firstValueFrom(interceptor.intercept(context(), { handle: () => of('ok') }))
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', routeTemplate: '/api/v1/me', statusCode: 200 }),
      'http.request.completed',
    )
  })

  it('logs one boundary error and rethrows it', async () => {
    const info = vi.fn()
    const error = vi.fn()
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10)
    const failure = new Error('boom')
    await expect(firstValueFrom(interceptor.intercept(
      context(500),
      { handle: () => throwError(() => failure) },
    ))).rejects.toBe(failure)
    expect(error).toHaveBeenCalledTimes(1)
    expect(info).not.toHaveBeenCalled()
  })
})
