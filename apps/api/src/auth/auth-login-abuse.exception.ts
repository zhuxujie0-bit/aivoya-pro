import { HttpException, HttpStatus } from '@nestjs/common'

export class AuthLoginAbuseHttpException extends HttpException {
  readonly retryAfterSeconds: number

  private constructor(code: 'AUTH_LOGIN_RETRY_LATER' | 'AUTH_LOGIN_TEMPORARILY_UNAVAILABLE', status: HttpStatus, retryAfterSeconds: number) {
    if (!Number.isSafeInteger(retryAfterSeconds) || retryAfterSeconds <= 0) {
      throw new Error('retryAfterSeconds must be a positive safe integer')
    }
    super({ code }, status)
    this.retryAfterSeconds = retryAfterSeconds
  }

  static retryLater(retryAfterSeconds: number): AuthLoginAbuseHttpException {
    return new AuthLoginAbuseHttpException('AUTH_LOGIN_RETRY_LATER', HttpStatus.TOO_MANY_REQUESTS, retryAfterSeconds)
  }

  static temporarilyUnavailable(retryAfterSeconds: number): AuthLoginAbuseHttpException {
    return new AuthLoginAbuseHttpException('AUTH_LOGIN_TEMPORARILY_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, retryAfterSeconds)
  }
}
