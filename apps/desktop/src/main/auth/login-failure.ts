import { ApiError } from '@aivoya/api-client'

export function loginFailure(error: unknown): { ok: false; code: string; message: string } {
  if (error instanceof ApiError) {
    const knownMessage = {
      AUTH_INVALID_CREDENTIALS: '邮箱或密码不正确。',
      AUTH_TENANT_REQUIRED: '此账号属于多个企业空间，请填写空间标识。',
      RATE_LIMITED: '登录尝试过于频繁，请稍后再试。',
    }[error.code]
    const message = knownMessage
      ?? (error.status === 404
        ? '线上 Aivoya 版本暂不支持此客户端，请联系管理员升级服务。'
        : '登录失败，请检查信息后重试。')
    return { ok: false, code: error.code, message }
  }
  return { ok: false, code: 'AUTH_UNAVAILABLE', message: '暂时无法连接 Aivoya，请稍后再试。' }
}
