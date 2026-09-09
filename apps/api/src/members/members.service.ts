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
  WORKSPACE_FUNCTION_IDS,
  type CreateMemberRequest,
  type MemberStatus,
  type MemberView,
  type UpdateMemberRequest,
  type WorkspaceFunctionId,
} from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { applyRole, TENANT_ADMIN_ROLE_KEY } from './apply-role.js'
import { MemberProvisioner } from './member-provisioner.js'
import { assertSeatAvailable, computeSeatUsage, type SeatUsage } from './seat-enforcement.js'

/**
 * Sentinel membership id for the operator (internal staff) acting cross-tenant. The operator has
 * no membership in the target tenant, so the self-lockout guards in `update`/`prepareReset`
 * (which compare against `auth.membershipId`) must never match a real row — this zero-UUID
 * guarantees that.
 */
const OPERATOR_SENTINEL_MEMBERSHIP_ID = '00000000-0000-4000-8000-000000000000'

export const MEMBER_PROVISIONER = Symbol('MEMBER_PROVISIONER')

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
        // Scope by tenantId explicitly, not RLS alone: the runtime connection may run as a
        // role that bypasses row-level security (e.g. a superuser in dev), in which case an
        // RLS-only filter would leak every tenant's members into one tenant's team list.
        where: { tenantId: auth.tenantId, status: { not: 'REMOVED' } },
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
        // Track whether this is a NET-NEW membership; the upsert below re-provisions an
        // existing member (which must never be blocked by the seat cap — e.g. an edit).
        let membershipExistsHere = false
        if (existing) {
          const membershipHere = await tx.membership.findUnique({
            where: { tenantId_userId: { tenantId: auth.tenantId, userId: existing.id } },
          })
          if (!membershipHere) {
            throw new ConflictException({ code: 'EMAIL_IN_USE' })
          }
          membershipExistsHere = true
        }
        // Only enforce the seat cap for a net-new user/membership.
        if (!membershipExistsHere) {
          await assertSeatAvailable(tx, auth.tenantId)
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
        await applyRole(tx, auth.tenantId, membership.id, user.id, body.displayName, body.isAdmin, grantedFunctions)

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
          await applyRole(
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

  /**
   * Prepare an admin-initiated password reset for a member: load the member, preserve their
   * current role/functions (so the reset link doesn't change permissions), and revoke their
   * live sessions so the old (forgotten) password can't be used. Returns the role context the
   * caller turns into a reset invite link. Does NOT touch the acting admin's own session.
   */
  async prepareReset(
    auth: AuthContext,
    requestId: string,
    membershipId: string,
  ): Promise<{ email: string; displayName: string; isAdmin: boolean; functions: WorkspaceFunctionId[] }> {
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

        const isAdmin = this.isAdmin(membership)
        const functions = this.currentFunctions(membership, isAdmin)

        // Force the forgotten password out of use — revoke the member's live sessions.
        // Skip when the admin is resetting their own account so they aren't logged out mid-action.
        if (membership.id !== auth.membershipId) {
          await tx.session.updateMany({
            where: { tenantId: auth.tenantId, membershipId, revokedAt: null },
            data: { revokedAt: new Date(), revokedReason: 'password_reset' },
          })
        }

        return {
          email: membership.user.emailNormalized,
          displayName: membership.user.displayName,
          isAdmin,
          functions,
        }
      },
    )
  }

  /* ===================== Operator (cross-tenant) member management =====================
   * These power the internal operator console. They reuse the exact same tenant-scoped logic
   * above by synthesizing an AuthContext whose tenantId is the TARGET tenant and whose
   * membershipId is a sentinel (so the acting-on-self guards never fire cross-tenant). The
   * provisioner writes with `SET LOCAL ROLE aivoya_owner` + `app.tenant_id = targetTenant`, so
   * every write lands in the right tenant regardless of who the operator is. Guarded upstream by
   * `system.admin` on the operator routes. */

  private operatorContext(tenantId: string, actorId: string): AuthContext {
    return {
      actorId,
      tenantId,
      membershipId: OPERATOR_SENTINEL_MEMBERSHIP_ID,
      sessionId: '',
      permissions: [],
    }
  }

  /** List a target tenant's members plus its seat usage (operator console). */
  async adminList(
    tenantId: string,
    operatorActorId: string,
    requestId: string,
  ): Promise<{ members: MemberView[]; seats: SeatUsage }> {
    const ctx = this.operatorContext(tenantId, operatorActorId)
    const { members } = await this.list(ctx, requestId)
    const seats = await withTenantTransaction(this.context(ctx, requestId), (tx) =>
      computeSeatUsage(tx, tenantId),
    )
    return { members, seats }
  }

  /** Create a member in a target tenant (seat-enforced with any override). */
  adminCreate(
    tenantId: string,
    operatorActorId: string,
    requestId: string,
    body: CreateMemberRequest,
  ): Promise<MemberView> {
    return this.create(this.operatorContext(tenantId, operatorActorId), requestId, body)
  }

  /** Edit a target tenant member's role/functions/status (operator console). */
  adminUpdate(
    tenantId: string,
    operatorActorId: string,
    requestId: string,
    membershipId: string,
    body: UpdateMemberRequest,
  ): Promise<MemberView> {
    return this.update(
      this.operatorContext(tenantId, operatorActorId),
      requestId,
      membershipId,
      body,
    )
  }

  /** Prepare a password reset for a target tenant member; caller issues the invite link. */
  adminPrepareReset(
    tenantId: string,
    operatorActorId: string,
    requestId: string,
    membershipId: string,
  ): Promise<{ email: string; displayName: string; isAdmin: boolean; functions: WorkspaceFunctionId[] }> {
    return this.prepareReset(
      this.operatorContext(tenantId, operatorActorId),
      requestId,
      membershipId,
    )
  }

  /** Soft-remove a member from a target tenant: mark REMOVED and revoke their live sessions. */
  async adminRemove(
    tenantId: string,
    operatorActorId: string,
    requestId: string,
    membershipId: string,
  ): Promise<{ ok: true }> {
    const provisioner = this.requireProvisioner()
    await provisioner.withPrivilegedTransaction(
      { tenantId, actorId: operatorActorId, requestId },
      async (tx) => {
        const membership = await tx.membership.findUnique({
          where: { tenantId_id: { tenantId, id: membershipId } },
        })
        if (!membership) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND' })
        await tx.membership.update({
          where: { tenantId_id: { tenantId, id: membershipId } },
          data: { status: 'REMOVED', removedAt: new Date(), suspendedAt: null },
        })
        await tx.session.updateMany({
          where: { tenantId, membershipId, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'member_removed' },
        })
      },
    )
    return { ok: true }
  }

  /** Set (or clear, with null) a target tenant's manual seat-limit override. */
  async adminSetSeatLimit(
    tenantId: string,
    operatorActorId: string,
    requestId: string,
    seatLimit: number | null,
  ): Promise<{ seatLimitOverride: number | null }> {
    const provisioner = this.requireProvisioner()
    await provisioner.withPrivilegedTransaction(
      { tenantId, actorId: operatorActorId, requestId },
      async (tx) => {
        await tx.tenant.update({
          where: { id: tenantId },
          data: { seatLimitOverride: seatLimit },
        })
      },
    )
    return { seatLimitOverride: seatLimit }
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
