import { Controller, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common'
import { AuthenticatedRequestContextGuard } from '../auth/authenticated-request-context.guard.js'
import { PermissionGuard } from '../auth/permission.guard.js'
import { requirePermission } from '../auth/require-permission.js'
import { SessionAuthGuard } from '../auth/session-auth.guard.js'
import { TenantGuard } from '../auth/tenant.guard.js'

@Controller('lead-search-plans')
@UseGuards(SessionAuthGuard, AuthenticatedRequestContextGuard, TenantGuard, PermissionGuard)
@requirePermission('lead.manage')
export class LeadSearchPlansUnavailableController {
  @Post('interpret')
  interpret(): never {
    throw new ServiceUnavailableException({ code: 'LEAD_PLANNER_UNAVAILABLE' })
  }

  @Post('generate')
  generate(): never {
    throw new ServiceUnavailableException({ code: 'LEAD_PLANNER_UNAVAILABLE' })
  }
}
