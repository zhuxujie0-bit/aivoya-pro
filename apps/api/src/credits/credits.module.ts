import { Module } from '@nestjs/common'
import { QuotaService } from '@aivoya/database'
import { AuthModule } from '../auth/auth.module.js'
import { CreditsController } from './credits.controller.js'
import { CreditSpendService } from './credit-spend.service.js'

/** 桌面端扣费端点。无需 NodeConfig，所以是静态模块而非 register(config)。 */
@Module({
  imports: [AuthModule],
  controllers: [CreditsController],
  providers: [QuotaService, CreditSpendService],
})
export class CreditsModule {}
