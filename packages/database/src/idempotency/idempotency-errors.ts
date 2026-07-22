export class IdempotencyError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = new.target.name
  }
}

export class IdempotencyKeyRequiredError extends IdempotencyError {
  constructor() {
    super('IDEMPOTENCY_KEY_REQUIRED', 400, 'Idempotency-Key is required')
  }
}

export class IdempotencyKeyReusedError extends IdempotencyError {
  constructor() {
    super('IDEMPOTENCY_KEY_REUSED', 409, 'Idempotency-Key was reused for a different command')
  }
}

export class IdempotencyInProgressError extends IdempotencyError {
  readonly retryAfter = 1

  constructor() {
    super('IDEMPOTENCY_IN_PROGRESS', 409, 'An identical command is still in progress')
  }
}
