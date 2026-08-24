import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { requestContextStore, type ErrorReporter } from '@aivoya/observability'
import { AuthLoginAbuseHttpException } from '../auth/auth-login-abuse.exception.js'

@Catch()
export class ErrorReportingExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly reporter: ErrorReporter,
    private readonly adapterHost: Pick<HttpAdapterHost, 'httpAdapter'>,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : 500
    if (status >= 500) {
      try {
        this.reporter.capture(exception, {
          ...requestContextStore.get(),
          code: 'HTTP_UNHANDLED_5XX',
        })
      } catch {
        // Error telemetry is best-effort and must not change the HTTP outcome.
      }
    }

    const response = host.switchToHttp().getResponse()
    const httpAdapter = this.adapterHost.httpAdapter
    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response)
      return
    }
    if (exception instanceof AuthLoginAbuseHttpException
      && Number.isSafeInteger(exception.retryAfterSeconds)
      && exception.retryAfterSeconds > 0) {
      httpAdapter.setHeader(response, 'Retry-After', String(exception.retryAfterSeconds))
    }
    const exceptionResponse = exception instanceof HttpException ? exception.getResponse() : undefined
    const body = exceptionResponse && typeof exceptionResponse === 'object'
      ? exceptionResponse
      : exceptionResponse
        ? { statusCode: status, message: exceptionResponse }
        : { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' }
    httpAdapter.reply(response, body, status)
  }
}
