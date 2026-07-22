import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import type { Request } from 'express'
import type { Observable } from 'rxjs'

@Injectable()
export class AuthenticatedRequestContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const auth = context.switchToHttp().getRequest<Request>().auth
    if (auth) {
      requestContextStore.assign({
        actorId: auth.actorId,
        tenantId: auth.tenantId,
        membershipId: auth.membershipId,
        sessionId: auth.sessionId,
        permissions: auth.permissions,
      })
    }
    return next.handle()
  }
}
