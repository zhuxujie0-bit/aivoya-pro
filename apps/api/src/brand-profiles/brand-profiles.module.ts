import { Module } from '@nestjs/common'
import { BrandProfileStore } from '@aivoya/database'

import { AuthModule } from '../auth/auth.module.js'
import { BrandProfilesController } from './brand-profiles.controller.js'
import { BrandProfilesService } from './brand-profiles.service.js'

@Module({
  imports: [AuthModule],
  controllers: [BrandProfilesController],
  providers: [BrandProfileStore, BrandProfilesService],
})
export class BrandProfilesModule {}
