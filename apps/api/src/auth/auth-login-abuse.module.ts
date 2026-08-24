import { Global, Module, type DynamicModule } from '@nestjs/common'
import { Redis } from 'ioredis'
import type { NodeConfig } from '@aivoya/config'
import {
  AUTH_LOGIN_ABUSE_CONFIG,
  AUTH_LOGIN_ABUSE_REDIS,
  AuthLoginAbuseService,
} from './auth-login-abuse.service.js'
import { AuthHumanVerificationService } from './auth-human-verification.service.js'

@Global()
@Module({})
export class AuthLoginAbuseModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: AuthLoginAbuseModule,
      global: true,
      providers: [
        { provide: AUTH_LOGIN_ABUSE_CONFIG, useValue: config },
        {
          provide: AUTH_LOGIN_ABUSE_REDIS,
          useFactory: () => {
            const redis = new Redis(config.redisUrl, {
              lazyConnect: true,
              enableOfflineQueue: false,
              maxRetriesPerRequest: 1,
              connectTimeout: 500,
              commandTimeout: 500,
              retryStrategy: (times) => (times <= 1 ? 100 : null),
              reconnectOnError: () => false,
            })
            // The service maps Redis availability to a fixed HTTP outcome; raw ioredis errors
            // are intentionally not emitted as process-level logs.
            redis.on('error', () => undefined)
            return redis
          },
        },
        AuthLoginAbuseService,
        AuthHumanVerificationService,
      ],
      exports: [AuthLoginAbuseService, AuthHumanVerificationService],
    }
  }
}
