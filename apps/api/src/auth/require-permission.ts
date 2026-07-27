import { SetMetadata } from '@nestjs/common'
import type { PermissionKey } from '@aivoya/contracts'

export const REQUIRED_PERMISSION = Symbol('aivoya.required-permission')

export function requirePermission(key: PermissionKey): MethodDecorator & ClassDecorator {
  return SetMetadata(REQUIRED_PERMISSION, key)
}
