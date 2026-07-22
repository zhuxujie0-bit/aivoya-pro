import { randomUUID } from 'node:crypto'
import { Injectable, type NestMiddleware } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import type { NextFunction, Request, Response } from 'express'

const REQUEST_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9A-HJKMNP-TV-Z]{26})$/i

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const supplied = request.header('x-request-id')
    const requestId = supplied && REQUEST_ID.test(supplied) ? supplied : randomUUID()
    const traceId = request.header('x-trace-id')

    response.setHeader('X-Request-ID', requestId)
    requestContextStore.run(
      {
        requestId,
        traceId: traceId && REQUEST_ID.test(traceId) ? traceId : requestId,
        source: 'api',
        actorId: null,
        tenantId: null,
        membershipId: null,
        sessionId: null,
        permissions: [],
      },
      next,
    )
  }
}
