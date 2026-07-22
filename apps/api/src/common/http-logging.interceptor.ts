import { Inject, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common'
import type { Logger } from '@aivoya/observability'
import { catchError, finalize, type Observable, throwError } from 'rxjs'

export const APP_LOGGER = Symbol('APP_LOGGER')

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  constructor(
    @Inject(APP_LOGGER) private readonly logger: Pick<Logger, 'info' | 'error'>,
    private readonly now: () => number = () => performance.now(),
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const startedAt = this.now()
    let failed = false
    const http = context.switchToHttp()
    const request = http.getRequest<{ method: string; route?: { path?: string } }>()
    const response = http.getResponse<{ statusCode: number }>()
    const fields = () => ({
      method: request.method,
      routeTemplate: request.route?.path ?? 'unknown',
      statusCode: response.statusCode,
      durationMs: Math.max(0, this.now() - startedAt),
    })

    return next.handle().pipe(
      catchError((error: unknown) => {
        failed = true
        this.logger.error({ ...fields(), error }, 'http.request.failed')
        return throwError(() => error)
      }),
      finalize(() => {
        if (!failed) this.logger.info(fields(), 'http.request.completed')
      }),
    )
  }
}
