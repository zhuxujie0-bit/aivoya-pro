import { ServiceUnavailableException } from '@nestjs/common'
import { permissionsForFunctions, type WorkspaceFunctionId } from '@aivoya/contracts'
import type { Prisma } from '@aivoya/database'

export const TENANT_ADMIN_ROLE_KEY = 'tenant_admin'

/**
 * Rebuild the member's role assignment: tenant_admin for admins, else a per-member custom role.
 *
 * Shared by MembersService (create/update) and the accept-invite flow so both grant permissions
 * identically. Must run inside a privileged/owner transaction with app.tenant_id set.
 */
export async function applyRole(
  tx: Prisma.TransactionClient,
  tenantId: string,
  membershipId: string,
  userId: string,
  displayName: string,
  isAdmin: boolean,
  functions: readonly WorkspaceFunctionId[],
): Promise<void> {
  let roleId: string
  if (isAdmin) {
    const adminRole = await tx.role.findUnique({
      where: { tenantId_key: { tenantId, key: TENANT_ADMIN_ROLE_KEY } },
    })
    if (!adminRole) throw new ServiceUnavailableException({ code: 'TENANT_ADMIN_ROLE_MISSING' })
    roleId = adminRole.id
  } else {
    const role = await tx.role.upsert({
      where: { tenantId_key: { tenantId, key: `member:${userId}` } },
      create: { tenantId, key: `member:${userId}`, name: displayName, systemManaged: false },
      update: { name: displayName },
    })
    roleId = role.id
    await tx.rolePermission.deleteMany({ where: { tenantId, roleId } })
    const keys = permissionsForFunctions(functions)
    if (keys.length > 0) {
      await tx.rolePermission.createMany({
        data: keys.map((permissionKey) => ({ tenantId, roleId, permissionKey })),
      })
    }
  }
  await tx.membershipRole.deleteMany({ where: { tenantId, membershipId } })
  await tx.membershipRole.create({ data: { tenantId, membershipId, roleId } })
}
