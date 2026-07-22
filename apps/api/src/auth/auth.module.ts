import { Module } from '@nestjs/common'
import { AuthController } from './auth.controller.js'
import { MeService } from './me.service.js'
import { SessionRepository } from './session.repository.js'
import { SessionAuthGuard } from './session-auth.guard.js'
import { SessionService } from './session.service.js'
@Module({
  controllers: [AuthController],
  providers: [SessionRepository, SessionService, SessionAuthGuard, MeService],
  exports: [SessionRepository, SessionService, SessionAuthGuard],
})
export class AuthModule {}
