import { ConflictException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import { concat, EMPTY, firstValueFrom, lastValueFrom, of, throwError } from 'rxjs'
import { HttpLoggingInterceptor } from './http-logging.interceptor.js'

function context(statusCode = 200, auth?: {
  actorId: string
  tenantId: string
  membershipId: string
  sessionId: string
}) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', route: { path: '/api/v1/me' }, auth }),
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

  it('logs the final exception status and trusted authenticated identifiers', async () => {
    const info = vi.fn()
    const error = vi.fn()
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10)
    const failure = new ConflictException('quota exceeded')
    const auth = {
      actorId: 'actor-1',
      tenantId: 'tenant-1',
      membershipId: 'membership-1',
      sessionId: 'session-1',
    }

    await expect(firstValueFrom(interceptor.intercept(
      context(202, auth),
      { handle: () => throwError(() => failure) },
    ))).rejects.toBe(failure)

    expect(error).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 409,
      actorId: auth.actorId,
      tenantId: auth.tenantId,
      membershipId: auth.membershipId,
      sessionId: auth.sessionId,
    }), 'http.request.failed')
  })

  it('logs one completion record when the handler completes without emitting', async () => {
    const info = vi.fn()
    const error = vi.fn()
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10)

    await new Promise<void>((resolve, reject) => {
      interceptor.intercept(context(204), { handle: () => EMPTY }).subscribe({
        complete: resolve,
        error: reject,
      })
    })

    expect(info).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })

  it('logs one completion record for a multi-emission handler', async () => {
    const info = vi.fn()
    const error = vi.fn()
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10)

    await lastValueFrom(interceptor.intercept(context(), { handle: () => of('one', 'two') }))

    expect(info).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
  })

  it('logs only the boundary error after a partial emission', async () => {
    const info = vi.fn()
    const error = vi.fn()
    const interceptor = new HttpLoggingInterceptor({ info, error } as never, () => 10)
    const failure = new Error('boom')

    await expect(lastValueFrom(interceptor.intercept(
      context(500),
      { handle: () => concat(of('partial'), throwError(() => failure)) },
    ))).rejects.toBe(failure)

    expect(error).toHaveBeenCalledTimes(1)
    expect(info).not.toHaveBeenCalled()
  })
})
