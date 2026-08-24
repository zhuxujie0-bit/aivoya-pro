const PRODUCTION_API_BASE_URL = 'https://aivoya.szyqai.com/api/v1'
const PRODUCTION_WEB_ORIGIN = 'https://aivoya.szyqai.com'

export function resolveDesktopRuntimeConfig(input: {
  readonly isPackaged: boolean
  readonly env: NodeJS.ProcessEnv
}): Readonly<{ apiBaseUrl: string; webOrigin: string }> {
  if (input.isPackaged) {
    return { apiBaseUrl: PRODUCTION_API_BASE_URL, webOrigin: PRODUCTION_WEB_ORIGIN }
  }
  return {
    apiBaseUrl: input.env.AIVOYA_API_BASE_URL ?? 'http://127.0.0.1:3355/api/v1',
    webOrigin: input.env.AIVOYA_WEB_ORIGIN ?? PRODUCTION_WEB_ORIGIN,
  }
}
