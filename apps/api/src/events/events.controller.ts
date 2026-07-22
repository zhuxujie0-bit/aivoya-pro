import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { eventCursorSchema } from '@aivoya/contracts'
import type { Request, Response } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { SseStreamService } from './sse-stream.service.js'

type EventRequest = Request & {
  auth: AuthContext
  requestId: string
  sessionToken: string
}

@Controller('events')
@UseGuards(
  SessionAuthGuard,
  AuthenticatedRequestContextGuard,
  TenantGuard,
  PermissionGuard,
)
export class EventsController {
  constructor(@Inject(SseStreamService) private readonly streams: SseStreamService) {}

  @Get()
  @requirePermission('job.read')
  async events(
    @Req() request: EventRequest,
    @Res() response: Response,
    @Query('cursor') queryCursor?: string,
  ): Promise<void> {
    const header = request.headers['last-event-id']
    const headerCursor = typeof header === 'string' ? header : undefined
    const parsedHeader = parseCursor(headerCursor)
    const parsedQuery = parseCursor(queryCursor)
    if (parsedHeader !== undefined && parsedQuery !== undefined && parsedHeader !== parsedQuery) {
      throw new BadRequestException({ code: 'EVENT_CURSOR_MISMATCH' })
    }

    const controller = new AbortController()
    const abort = (): void => controller.abort()
    request.once('aborted', abort)
    response.once('close', abort)
    try {
      await this.streams.stream({
        auth: request.auth,
        sessionToken: request.sessionToken,
        requestId: request.requestId,
        cursor: parsedHeader ?? parsedQuery ?? 0n,
        response,
        signal: controller.signal,
      })
    } finally {
      request.off('aborted', abort)
      response.off('close', abort)
    }
  }
}

function parseCursor(value: string | undefined): bigint | undefined {
  if (value === undefined) return undefined
  const parsed = eventCursorSchema.safeParse(value)
  if (!parsed.success) throw new BadRequestException({ code: 'EVENT_CURSOR_INVALID' })
  return parsed.data
}
