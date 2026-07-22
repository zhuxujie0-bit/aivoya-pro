import { describe, expect, it } from 'vitest'
import { buildAuthImports } from './auth-module.factory.js'

describe('buildAuthImports', () => {
  it('includes DevAuthModule only when both development switches are enabled', () => {
    expect(
      buildAuthImports({ appEnv: 'development', devLoginEnabled: true } as never)
        .map((module) => ('name' in module ? module.name : 'dynamic')),
    ).toContain('DevAuthModule')
    expect(
      buildAuthImports({ appEnv: 'development', devLoginEnabled: false } as never)
        .map((module) => ('name' in module ? module.name : 'dynamic')),
    ).not.toContain('DevAuthModule')
  })

  it('refuses a production process with development login enabled', () => {
    expect(() =>
      buildAuthImports({ appEnv: 'production', devLoginEnabled: true } as never),
    ).toThrow('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
  })
})
