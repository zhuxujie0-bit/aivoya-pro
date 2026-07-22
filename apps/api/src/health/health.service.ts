import { Injectable } from '@nestjs/common'
import type { HealthResponse } from '@aivoya/contracts'

@Injectable()
export class HealthService {
  live(): HealthResponse {
    return { status: 'ok' }
  }

  ready(): HealthResponse {
    return { status: 'ok', dependencies: [] }
  }
}
