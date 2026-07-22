import type { DynamicModule, Type } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { AuthModule } from './auth.module.js'
import { DevAuthModule } from './dev/dev-auth.module.js'

export function buildAuthImports(
  config: NodeConfig,
): Array<Type<unknown> | DynamicModule> {
  if (config.appEnv === 'production' && config.devLoginEnabled) {
    throw new Error('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION')
  }

  return config.appEnv === 'development' && config.devLoginEnabled
    ? [AuthModule, DevAuthModule]
    : [AuthModule]
}
