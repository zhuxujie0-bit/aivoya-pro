import { createParamDecorator, type ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'
import type { SessionPrincipal } from './session-principal.js'

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): SessionPrincipal | undefined =>
    context.switchToHttp().getRequest<Request>().principal,
)
