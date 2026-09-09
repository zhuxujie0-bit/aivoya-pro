import { ApiError } from '@aivoya/api-client'
import { DesktopLoginRequestSchema } from '@aivoya/contracts/desktop-auth'
import { describe, expect, it } from 'vitest'
import { loginFailure } from './login-failure.js'

describe('loginFailure', () => {
  it.each([
    [new ApiError(401, 'AUTH_INVALID_CREDENTIALS', 'secret server text'), '邮箱或密码不正确。'],
    [new ApiError(409, 'AUTH_TENANT_REQUIRED', 'secret server text'), '此账号属于多个企业空间，请填写空间标识。'],
    [new ApiError(429, 'RATE_LIMITED', 'secret server text'), '登录尝试过于频繁，请稍后再试。'],
    [new ApiError(404, 'HTTP_ERROR', 'secret server text'), '线上 Aivoya 版本暂不支持此客户端，请联系管理员升级服务。'],
  ])('maps API errors without exposing raw server text', (error, message) => {
    expect(loginFailure(error)).toEqual({ ok: false, code: error.code, message })
  })

  it('maps network failures to service unavailability', () => {
    expect(loginFailure(new TypeError('fetch failed'))).toEqual({
      ok: false,
      code: 'AUTH_UNAVAILABLE',
      message: '暂时无法连接 Aivoya，请稍后再试。',
    })
  })
})

describe('客户端校验错误不能伪装成网络故障', () => {
  it('密码不足 12 位时指出是密码问题，而不是「无法连接」', () => {
    const error = DesktopLoginRequestSchema.safeParse({
      email: 'ljp@szyqai.com', password: 'short', remember: true,
    }).error!

    expect(loginFailure(error)).toEqual({
      ok: false,
      code: 'AUTH_PASSWORD_TOO_SHORT',
      message: '密码至少 12 位，请检查后重试。',
    })
  })

  it('真正的网络故障才报「无法连接」', () => {
    expect(loginFailure(new TypeError('fetch failed'))).toMatchObject({ code: 'AUTH_UNAVAILABLE' })
  })
})
