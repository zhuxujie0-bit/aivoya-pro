export class LoginFailure extends Error {}

export async function loginResponseError(response: Response, stage: 'login' | 'workspace'): Promise<LoginFailure> {
  if (response.status >= 500) return new LoginFailure(stage === 'workspace'
    ? 'cx-auth.failure.workspaceUnavailable'
    : 'cx-auth.failure.serviceUnavailable')
  if (response.status === 429) return new LoginFailure('cx-auth.failure.rateLimited')
  if (response.status === 409) return new LoginFailure('cx-auth.failure.workspaceConflict')
  const body = await response.json().catch(() => ({})) as { code?: string }
  if (body.code?.includes('HUMAN_VERIFICATION')) return new LoginFailure('cx-auth.failure.verificationExpired')
  if (stage === 'workspace') return new LoginFailure('cx-auth.failure.workspaceAccess')
  if (response.status === 401) return new LoginFailure('auth.login.invalidCredentials')
  if (response.status === 403) return new LoginFailure('cx-auth.failure.accountUnavailable')
  return new LoginFailure('cx-auth.failure.requestRejected')
}

export function loginFailureKey(error: unknown): string {
  return error instanceof LoginFailure ? error.message : 'cx-auth.failure.network'
}
