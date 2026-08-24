import type { DynamicModule, Type } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuthModule } from './auth.module.js'
import { DevAuthModule } from './dev/dev-auth.module.js'
import { AuthLoginAbuseModule } from './auth-login-abuse.module.js'

export function buildAuthImports(
  config: NodeConfig,
): Array<Type<unknown> | DynamicModule> {
  if (config.appEnv === 'production' && config.devLoginEnabled) {
    throw new Error('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
  }

  const abuseModule = AuthLoginAbuseModule.register(config)
  return config.appEnv === 'development' && config.devLoginEnabled
    ? [abuseModule, AuthModule, DevAuthModule]
    : [abuseModule, AuthModule]
}
