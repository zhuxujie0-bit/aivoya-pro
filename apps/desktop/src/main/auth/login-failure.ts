import { ApiError } from '@aivoya/api-client'
import { ZodError } from 'zod'

export function loginFailure(error: unknown): { ok: false; code: string; message: string } {
  // 客户端 zod 校验失败此前一路冒泡，最终显示成「暂时无法连接 Aivoya」——
  // 把“输入不合规”说成“网络故障”，用户只会反复重试密码，永远不知道问题在哪。
  // 最常见的就是密码不足 12 位（DesktopLoginRequestSchema 的 min(12)）。
  if (error instanceof ZodError) {
    const field = error.issues[0]?.path[0]
    // 码要分得够细，界面才能按码取对应语言的文案；message 只作中文兜底。
    const code = field === 'password' ? 'AUTH_PASSWORD_TOO_SHORT'
      : field === 'email' ? 'AUTH_EMAIL_INVALID'
      : 'AUTH_INPUT_INVALID'
    const message = code === 'AUTH_PASSWORD_TOO_SHORT' ? '密码至少 12 位，请检查后重试。'
      : code === 'AUTH_EMAIL_INVALID' ? '邮箱格式不正确。'
      : '登录信息填写有误，请检查后重试。'
    return { ok: false, code, message }
  }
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
