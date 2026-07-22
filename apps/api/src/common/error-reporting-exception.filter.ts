import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
  type HttpServer,
} from '@nestjs/common'
import { requestContextStore, type ErrorReporter } from '@aivoya/observability'

@Catch()
export class ErrorReportingExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly reporter: ErrorReporter,
    private readonly httpAdapter: HttpServer,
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
    if (this.httpAdapter.isHeadersSent(response)) {
      this.httpAdapter.end(response)
      return
    }
    const exceptionResponse = exception instanceof HttpException ? exception.getResponse() : undefined
    const body = exceptionResponse && typeof exceptionResponse === 'object'
      ? exceptionResponse
      : exceptionResponse
        ? { statusCode: status, message: exceptionResponse }
        : { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' }
    this.httpAdapter.reply(response, body, status)
  }
}
