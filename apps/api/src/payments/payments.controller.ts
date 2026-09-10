import { BadRequestException, Body, Controller, Get, Inject, Param, Post, UseGuards } from '@nestjs/common'
import { createCheckoutRequestSchema } from '@aivoya/contracts'
import { z } from 'zod'

import { CurrentPrincipal } from '../auth/current-principal.decorator.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import type { SessionPrincipal } from '../auth/session-principal.js'
import { PaymentsService } from './payments.service.js'

const uuidSchema = z.string().uuid()
const switchPlanRequestSchema = z.object({ planKey: z.string().min(1) })

/** Customer-facing self-serve checkout (session-authenticated). */
@Controller()
@UseGuards(SessionAuthGuard)
export class PaymentsController {
  constructor(@Inject(PaymentsService) private readonly service: PaymentsService) {}

  @Post('me/checkout')
  create(@CurrentPrincipal() principal: SessionPrincipal, @Body() body: unknown) {
    const parsed = createCheckoutRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.createCheckout(principal, parsed.data)
  }

  // Self-serve plan switch — only the Free plan (a ¥0 org-wide downgrade); admin-gated in the service.
  @Post('me/plan')
  switchPlan(@CurrentPrincipal() principal: SessionPrincipal, @Body() body: unknown) {
    const parsed = switchPlanRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return this.service.switchToFreePlan(principal, parsed.data.planKey)
  }

  @Get('me/checkout/:id')
  status(@CurrentPrincipal() principal: SessionPrincipal, @Param('id') id: string) {
    return this.service.getStatus(principal, this.uuid(id))
  }

  @Post('me/checkout/:id/simulate-paid')
  simulate(@CurrentPrincipal() principal: SessionPrincipal, @Param('id') id: string) {
    return this.service.simulatePaid(principal, this.uuid(id))
  }

  private uuid(value: string): string {
    if (!uuidSchema.safeParse(value).success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    return value
  }
}
