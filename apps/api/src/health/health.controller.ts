import { Controller, Get, Inject } from '@nestjs/common'
import { HealthService } from './health.service.js'

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get('live')
  live() {
    return this.health.live()
  }

  @Get('ready')
  ready() {
    return this.health.ready()
  }
}
