import { BadRequestException, Body, Controller, Inject, Post, Req, UseGuards } from '@nestjs/common'
import {
  GenerateSearchPlanRequestSchema,
  InterpretDraftRequestSchema,
} from '@aivoya/contracts'
import type { Request } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'
import { LeadSearchImageError, LeadSearchImageService } from './image-input.js'
import { LeadSearchPlannerError, LeadSearchPlannerService } from './lead-search-planner.service.js'

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string }

@Controller('lead-search-plans')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('lead.manage')
export class LeadSearchPlansController {
  constructor(
    @Inject(LeadSearchPlannerService) private readonly planner: LeadSearchPlannerService,
    @Inject(LeadSearchImageService) private readonly images: LeadSearchImageService,
  ) {}

  @Post('interpret')
  async interpret(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = InterpretDraftRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      const result = await this.planner.interpret(
        request.auth, request.requestId, parsed.data, requestSignal(request),
      )
      const imageAnalyses = []
      for (const uploadId of parsed.data.imageUploadIds) {
        imageAnalyses.push(await this.images.analyze(
          request.auth, request.requestId, uploadId, requestSignal(request),
        ))
      }
      if (imageAnalyses.length === 0) return result
      const existing = new Set(result.draft.images.map(({ uploadId }) => uploadId))
      const draft = {
        ...result.draft,
        images: [
          ...result.draft.images,
          ...imageAnalyses.filter(({ uploadId }) => !existing.has(uploadId)).map(({ image }) => image),
        ],
      }
      return { ...this.planner.guidance(draft), imageAnalyses }
    } catch (error) {
      rethrowPlannerError(error)
    }
  }

  @Post('generate')
  async generate(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = GenerateSearchPlanRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      return await this.planner.generate(
        request.auth, request.requestId, parsed.data.draft, requestSignal(request),
      )
    } catch (error) {
      rethrowPlannerError(error)
    }
  }
}

function rethrowPlannerError(error: unknown): never {
  if (error instanceof LeadSearchPlannerError || error instanceof LeadSearchImageError) {
    throw new BadRequestException({ code: error.code })
  }
  throw error
}

function requestSignal(request: Request): AbortSignal {
  const controller = new AbortController()
  if (request.aborted) controller.abort()
  else request.once('aborted', () => controller.abort())
  return controller.signal
}
