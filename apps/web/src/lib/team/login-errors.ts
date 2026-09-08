export class LoginFailure extends Error {}

export async function loginResponseError(response: Response, stage: 'login' | 'workspace'): Promise<LoginFailure> {
  if (response.status >= 500) return new LoginFailure(stage === 'workspace'
    ? '账号已通过验证，但工作区信息暂时不可用，请稍后重试。'
    : '登录服务暂时不可用，请稍后重试，无需修改密码。')
  if (response.status === 429) return new LoginFailure('登录尝试过于频繁，请稍后重试。')
  if (response.status === 409) return new LoginFailure('账号关联的工作区需要确认，请联系企业管理员。')
  const body = await response.json().catch(() => ({})) as { code?: string }
  if (body.code?.includes('HUMAN_VERIFICATION')) return new LoginFailure('人机验证已失效，请重新登录并完成验证。')
  if (stage === 'workspace') return new LoginFailure('无法读取当前账号的工作区，请重新登录或联系企业管理员。')
  if (response.status === 401) return new LoginFailure('邮箱或密码错误，请重新输入')
  if (response.status === 403) return new LoginFailure('当前账号暂时无法登录，请联系企业管理员。')
  return new LoginFailure('登录请求未通过，请检查输入后重试。')
}

export function loginFailureMessage(error: unknown): string {
  return error instanceof LoginFailure ? error.message : '无法连接登录服务，请检查网络后重试。'
}
