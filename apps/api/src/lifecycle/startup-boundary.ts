import { loadNodeConfig, type NodeConfig } from '@aivoya/config'

export async function runApiStartupBoundary(
  startup: () => Promise<void>,
  reportFailure: (error: unknown) => Promise<void> | void,
): Promise<void> {
  try {
    await startup()
  } catch (error) {
    try { await reportFailure(error) } catch { /* best effort */ }
  }
}

export function loadApiMainConfig(environment: NodeJS.ProcessEnv): NodeConfig {
  try {
    return loadNodeConfig(environment, 'api')
  } catch (error) {
    if (environment.APP_ENV === 'production' && environment.DEV_LOGIN_ENABLED === 'true') {
      throw new Error('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
    }
    throw error
  }
}
