import { ForbiddenException, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import type { PermissionKey } from '@aivoya/contracts'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { REQUIRED_PERMISSION } from './require-permission.js'

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PermissionKey | undefined>(
      REQUIRED_PERMISSION,
      [context.getHandler(), context.getClass()],
    )
    if (!required) return true
    const principal = context.switchToHttp().getRequest<Request>().auth
    if (!principal?.permissions.includes(required)) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED' })
    }
    return true
  }
}
