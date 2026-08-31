import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  functionsForPermissions,
  isAdminOnlyFunction,
  memberViewSchema,
  permissionsForFunctions,
  WORKSPACE_FUNCTION_IDS,
  type CreateMemberRequest,
  type MemberStatus,
  type MemberView,
  type UpdateMemberRequest,
  type WorkspaceFunctionId,
} from '@aivoya/contracts'
import { type Prisma, withTenantTransaction } from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { MemberProvisioner } from './member-provisioner.js'

export const MEMBER_PROVISIONER = Symbol('MEMBER_PROVISIONER')

const TENANT_ADMIN_ROLE_KEY = 'tenant_admin'

type MembershipWithRoles = {
  id: string
  userId: string
  status: string
  joinedAt: Date
  user: { emailNormalized: string; displayName: string }
  membershipRoles: Array<{
    role: { key: string; rolePermissions: Array<{ permissionKey: string }> }
  }>
}

@Injectable()
export class MembersService {
  constructor(
    @Inject(MEMBER_PROVISIONER) private readonly provisioner: MemberProvisioner | null,
  ) {}

  async list(auth: AuthContext, requestId: string): Promise<{ members: MemberView[] }> {
    const rows = await withTenantTransaction(this.context(auth, requestId), (tx) =>
      tx.membership.findMany({
        where: { status: { not: 'REMOVED' } },
        include: {
          user: { select: { emailNormalized: true, displayName: true } },
          membershipRoles: {
            include: { role: { include: { rolePermissions: { select: { permissionKey: true } } } } },
          },
        },
        orderBy: { joinedAt: 'asc' },
      }),
    )
    return { members: rows.map((row) => this.toView(row as MembershipWithRoles, auth.actorId)) }
  }

  async create(auth: AuthContext, requestId: string, body: CreateMemberRequest): Promise<MemberView> {
    const provisioner = this.requireProvisioner()
    const passwordHash = await provisioner.hashPassword(body.password)
    const email = body.email
    const grantedFunctions = this.sanitizeFunctions(body.functions, body.isAdmin)

    const view = await provisioner.withPrivilegedTransaction(
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId },
      async (tx) => {
        // Guard against hijacking an account that already exists in another tenant:
        // users has no RLS so we can see the global row, but memberships are tenant-scoped.
        const existing = await tx.user.findUnique({ where: { emailNormalized: email } })
        if (existing) {
          const membershipHere = await tx.membership.findUnique({
            where: { tenantId_userId: { tenantId: auth.tenantId, userId: existing.id } },
          })
          if (!membershipHere) {
            throw new ConflictException({ code: 'EMAIL_IN_USE' })
          }
        }

        const user = await tx.user.upsert({
          where: { emailNormalized: email },
          create: { emailNormalized: email, displayName: body.displayName, status: 'ACTIVE', devCredentialHash: passwordHash },
          update: { displayName: body.displayName, status: 'ACTIVE', devCredentialHash: passwordHash },
        })
        await tx.passwordCredential.upsert({
          where: { userId: user.id },
          create: { userId: user.id, passwordHash, algorithm: 'ARGON2ID' },
          update: { passwordHash, algorithm: 'ARGON2ID' },
        })
        const membership = await tx.membership.upsert({
          where: { tenantId_userId: { tenantId: auth.tenantId, userId: user.id } },
          create: { tenantId: auth.tenantId, userId: user.id, status: 'ACTIVE' },
          update: { status: 'ACTIVE', suspendedAt: null, removedAt: null },
        })
        await this.applyRole(tx, auth.tenantId, membership.id, user.id, body.displayName, body.isAdmin, grantedFunctions)

        return this.buildView({
          membershipId: membership.id,
          userId: user.id,
          email,
          displayName: body.displayName,
          status: 'ACTIVE',
          isAdmin: body.isAdmin,
          functions: grantedFunctions,
          isSelf: user.id === auth.actorId,
          joinedAt: membership.joinedAt,
        })
      },
    )
    return view
  }

  async update(
    auth: AuthContext,
    requestId: string,
    membershipId: string,
    body: UpdateMemberRequest,
  ): Promise<MemberView> {
    const provisioner = this.requireProvisioner()

    return provisioner.withPrivilegedTransaction(
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId },
      async (tx) => {
        const membership = (await tx.membership.findUnique({
          where: { tenantId_id: { tenantId: auth.tenantId, id: membershipId } },
          include: {
            user: { select: { emailNormalized: true, displayName: true } },
            membershipRoles: {
              include: { role: { include: { rolePermissions: { select: { permissionKey: true } } } } },
            },
          },
        })) as MembershipWithRoles | null
        if (!membership) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND' })

        const currentIsAdmin = this.isAdmin(membership)
        const nextIsAdmin = body.isAdmin ?? currentIsAdmin

        // Prevent an admin from locking themselves out (suspend or demote self).
        if (membership.id === auth.membershipId) {
          if (body.status === 'SUSPENDED') throw new ForbiddenException({ code: 'CANNOT_SUSPEND_SELF' })
          if (nextIsAdmin === false) throw new ForbiddenException({ code: 'CANNOT_DEMOTE_SELF' })
        }

        let status: MemberStatus = membership.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE'
        if (body.status) {
          status = body.status
          await tx.membership.update({
            where: { tenantId_id: { tenantId: auth.tenantId, id: membershipId } },
            data: {
              status: body.status,
              suspendedAt: body.status === 'SUSPENDED' ? new Date() : null,
              removedAt: null,
            },
          })
          if (body.status === 'SUSPENDED') {
            await tx.session.updateMany({
              where: { tenantId: auth.tenantId, membershipId, revokedAt: null },
              data: { revokedAt: new Date(), revokedReason: 'member_suspended' },
            })
          }
        }

        let functions = this.currentFunctions(membership, currentIsAdmin)
        if (body.functions !== undefined || body.isAdmin !== undefined) {
          functions = this.sanitizeFunctions(body.functions ?? functions, nextIsAdmin)
          await this.applyRole(
            tx,
            auth.tenantId,
            membership.id,
            membership.userId,
            membership.user.displayName,
            nextIsAdmin,
            functions,
          )
        }

        return this.buildView({
          membershipId: membership.id,
          userId: membership.userId,
          email: membership.user.emailNormalized,
          displayName: membership.user.displayName,
          status,
          isAdmin: nextIsAdmin,
          functions,
          isSelf: membership.userId === auth.actorId,
          joinedAt: membership.joinedAt,
        })
      },
    )
  }

  /** Rebuild the member's role assignment: tenant_admin for admins, else a per-member custom role. */
  private async applyRole(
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

  private requireProvisioner(): MemberProvisioner {
    if (!this.provisioner) {
      throw new ServiceUnavailableException({ code: 'MEMBER_PROVISIONING_UNAVAILABLE' })
    }
    return this.provisioner
  }

  private sanitizeFunctions(
    functions: readonly WorkspaceFunctionId[],
    isAdmin: boolean,
  ): WorkspaceFunctionId[] {
    if (isAdmin) return [...WORKSPACE_FUNCTION_IDS]
    const requested = new Set(functions)
    // Drop admin-only functions and de-duplicate, preserving catalog order.
    return WORKSPACE_FUNCTION_IDS.filter((id) => requested.has(id) && !isAdminOnlyFunction(id))
  }

  private isAdmin(membership: MembershipWithRoles): boolean {
    return membership.membershipRoles.some((link) => link.role.key === TENANT_ADMIN_ROLE_KEY)
  }

  private currentFunctions(membership: MembershipWithRoles, isAdmin: boolean): WorkspaceFunctionId[] {
    if (isAdmin) return [...WORKSPACE_FUNCTION_IDS]
    const keys = membership.membershipRoles.flatMap((link) =>
      link.role.rolePermissions.map((permission) => permission.permissionKey),
    )
    return functionsForPermissions(keys)
  }

  private toView(membership: MembershipWithRoles, actorId: string): MemberView {
    const isAdmin = this.isAdmin(membership)
    return this.buildView({
      membershipId: membership.id,
      userId: membership.userId,
      email: membership.user.emailNormalized,
      displayName: membership.user.displayName,
      status: membership.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
      isAdmin,
      functions: this.currentFunctions(membership, isAdmin),
      isSelf: membership.userId === actorId,
      joinedAt: membership.joinedAt,
    })
  }

  private buildView(input: {
    membershipId: string
    userId: string
    email: string
    displayName: string
    status: MemberStatus
    isAdmin: boolean
    functions: readonly WorkspaceFunctionId[]
    isSelf: boolean
    joinedAt: Date
  }): MemberView {
    return memberViewSchema.parse({
      membershipId: input.membershipId,
      userId: input.userId,
      email: input.email,
      displayName: input.displayName,
      status: input.status,
      isAdmin: input.isAdmin,
      functions: input.functions,
      isSelf: input.isSelf,
      joinedAt: input.joinedAt.toISOString(),
    })
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }
}
