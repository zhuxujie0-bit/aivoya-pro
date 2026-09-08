import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'

import { AuthModule } from '../auth/auth.module.js'
import { MembersModule } from '../members/members.module.js'
import { BillingAdminController } from './billing-admin.controller.js'
import { BILLING_ADMIN_DATABASE_URL, BillingAdminService } from './billing-admin.service.js'

@Module({})
export class BillingAdminModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: BillingAdminModule,
      imports: [AuthModule, MembersModule.register(config)],
      controllers: [BillingAdminController],
      providers: [
        BillingAdminService,
        {
          provide: BILLING_ADMIN_DATABASE_URL,
          // Prefer a dedicated BYPASSRLS admin connection; fall back to the app's URL.
          useValue: process.env.ADMIN_DATABASE_URL?.trim() || config.databaseUrl,
        },
      ],
    }
  }
}
