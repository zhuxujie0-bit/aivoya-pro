import { Module } from '@nestjs/common'
import { AuthModule } from '../auth.module.js'
import { DevLoginController } from './dev-login.controller.js'
import { DevLoginService } from './dev-login.service.js'

@Module({
  imports: [AuthModule],
  controllers: [DevLoginController],
  providers: [DevLoginService],
})
export class DevAuthModule {}
