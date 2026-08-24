import { describe, expect, it } from 'vitest'
import { resolveDesktopRuntimeConfig } from './runtime-config.js'

describe('resolveDesktopRuntimeConfig', () => {
  it('pins packaged builds to the deployed Aivoya origins', () => {
    expect(resolveDesktopRuntimeConfig({
      isPackaged: true,
      env: {
        AIVOYA_API_BASE_URL: 'https://attacker.invalid/api/v1',
        AIVOYA_WEB_ORIGIN: 'https://attacker.invalid',
      },
    })).toEqual({
      apiBaseUrl: 'https://aivoya.szyqai.com/api/v1',
      webOrigin: 'https://aivoya.szyqai.com',
    })
  })

  it('keeps explicit development origins and safe defaults', () => {
    expect(resolveDesktopRuntimeConfig({ isPackaged: false, env: {} })).toEqual({
      apiBaseUrl: 'http://127.0.0.1:3355/api/v1',
      webOrigin: 'https://aivoya.szyqai.com',
    })
    expect(resolveDesktopRuntimeConfig({
      isPackaged: false,
      env: {
        AIVOYA_API_BASE_URL: 'http://127.0.0.1:4455/api/v1',
        AIVOYA_WEB_ORIGIN: 'http://localhost:4456',
      },
    })).toEqual({
      apiBaseUrl: 'http://127.0.0.1:4455/api/v1',
      webOrigin: 'http://localhost:4456',
    })
  })
})
