import { HttpException, Inject, Injectable, Optional, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common'
import type { Logger } from '@aivoya/observability'
import { catchError, finalize, type Observable, throwError } from 'rxjs'

export const APP_LOGGER = Symbol('APP_LOGGER')

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  constructor(
    @Inject(APP_LOGGER) private readonly logger: Pick<Logger, 'info' | 'error'>,
    @Optional()
    private readonly now: () => number = () => performance.now(),
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const startedAt = this.now()
    let failed = false
    const http = context.switchToHttp()
    const request = http.getRequest<{
      method: string
      route?: { path?: string }
      auth?: {
        actorId: string
        tenantId: string
        membershipId: string
        sessionId: string
      }
    }>()
    const response = http.getResponse<{ statusCode: number }>()
    const authFields = request.auth
      ? {
          actorId: request.auth.actorId,
          tenantId: request.auth.tenantId,
          membershipId: request.auth.membershipId,
          sessionId: request.auth.sessionId,
        }
      : {}
    const fields = (statusCode = response.statusCode) => ({
      method: request.method,
      routeTemplate: request.route?.path ?? 'unknown',
      statusCode,
      durationMs: Math.max(0, this.now() - startedAt),
      ...authFields,
    })

    return next.handle().pipe(
      catchError((error: unknown) => {
        failed = true
        const statusCode = error instanceof HttpException ? error.getStatus() : 500
        this.logger.error({ ...fields(statusCode), error }, 'http.request.failed')
        return throwError(() => error)
      }),
      finalize(() => {
        if (!failed) this.logger.info(fields(), 'http.request.completed')
      }),
    )
  }
}
