import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import type { Request } from 'express'

import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { findCustomersRunRequestSchema } from './find-customers-request.schema.js'
import {
  FIND_CUSTOMERS_WORKFLOW,
  type FindCustomersWorkflowPort,
} from './find-customers-workflow.port.js'
import { FindCustomersWorkflowError } from './production-find-customers-workflow.js'
import type { FindCustomersRunView } from './find-customers-run.store.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

/**
 * Canonical agent-runs endpoint for the find-customers chain. The web enqueue
 * hook (apps/web find-customers-enqueue.ts) POSTs here forwarding the browser
 * session cookie; the SessionAuthGuard/TenantGuard stack resolves the tenant.
 * Mounted under the global 'api/v1' prefix → /api/v1/agent-runs/find-customers.
 */
@Controller('agent-runs')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
export class FindCustomersController {
  constructor(
    @Inject(FIND_CUSTOMERS_WORKFLOW) private readonly workflow: FindCustomersWorkflowPort,
  ) {}

  @Post('find-customers')
  @HttpCode(202)
  @requirePermission('job.create')
  async createRun(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = findCustomersRunRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    const normalizedKey = idempotencyKey?.trim() || request.requestId
    if (normalizedKey.length > 255) throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_INVALID' })
    try {
      const request_ = {
        product: parsed.data.product,
        ...(parsed.data.strategy ? { strategy: parsed.data.strategy } : {}),
      }
      const result = await this.workflow.createRun(this.context(request), request_, {
        idempotencyKey: normalizedKey,
      })
      return { ...publicRunView(result.view), replayed: result.replayed }
    } catch (error) {
      rethrow(error)
    }
  }

  @Get('find-customers/:id')
  @Header('Cache-Control', 'no-store')
  @requirePermission('job.read')
  async getRun(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    if (!uuidPattern.test(id)) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      return publicRunView(await this.workflow.getRun(this.context(request), id))
    } catch (error) {
      rethrow(error)
    }
  }

  private context(request: AuthenticatedRequest) {
    return {
      tenantId: request.auth.tenantId,
      actorId: request.auth.actorId,
      requestId: request.requestId,
    }
  }
}

export type PublicFindCustomersRunView = Readonly<{
  jobId: string
  findCustomersRunId: string
  status: string
  progress: number
  errorCode: string | null
  result: unknown
  createdAt: string
  updatedAt: string
}>

function publicRunView(view: FindCustomersRunView): PublicFindCustomersRunView {
  return {
    jobId: view.jobId,
    findCustomersRunId: view.findCustomersRunId,
    status: view.status,
    progress: view.progress,
    errorCode: view.errorCode,
    result: view.result,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
}

function rethrow(error: unknown): never {
  if (!(error instanceof FindCustomersWorkflowError)) throw error
  const body = { code: error.code }
  if (error.status === 404) throw new NotFoundException(body)
  if (error.status === 409) throw new ConflictException(body)
  throw new BadRequestException(body)
}
