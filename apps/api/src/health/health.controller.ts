import { Controller, Get, Inject, Res } from '@nestjs/common'
import type { Response } from 'express'
import { HealthService } from './health.service.js'

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get('live')
  live() {
    return this.health.live()
  }

  @Get('ready')
  async ready(@Res() response: Response) {
    const result = await this.health.ready()
    return response.status(result.status === 'unavailable' ? 503 : 200).json(result)
  }
}
