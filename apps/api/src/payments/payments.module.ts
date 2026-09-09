import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'

import { AuthModule } from '../auth/auth.module.js'
import { PaymentsController } from './payments.controller.js'
import { PaymentsWebhookController } from './payments-webhook.controller.js'
import {
  PAYMENTS_ADMIN_DATABASE_URL,
  PAYMENTS_APP_DATABASE_URL,
  PAYMENT_PROVIDER_MODE,
  PaymentsService,
} from './payments.service.js'

@Module({})
export class PaymentsModule {
  static register(config: NodeConfig): DynamicModule {
    const mode = process.env.PAYMENTS_PROVIDER?.trim() === 'live' ? 'live' : 'mock'
    return {
      module: PaymentsModule,
      imports: [AuthModule],
      controllers: [PaymentsController, PaymentsWebhookController],
      providers: [
        PaymentsService,
        { provide: PAYMENTS_APP_DATABASE_URL, useValue: config.databaseUrl },
        // Provisioning on payment success needs the BYPASSRLS/owner-capable admin connection.
        { provide: PAYMENTS_ADMIN_DATABASE_URL, useValue: process.env.ADMIN_DATABASE_URL?.trim() || config.databaseUrl },
        { provide: PAYMENT_PROVIDER_MODE, useValue: mode },
      ],
    }
  }
}
