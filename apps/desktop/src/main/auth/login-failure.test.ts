import { ApiError } from '@aivoya/api-client'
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
