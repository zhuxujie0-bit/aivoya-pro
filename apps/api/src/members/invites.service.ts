import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  inviteViewSchema,
  invitePendingSchema,
  type CreateInviteRequest,
  type InvitePending,
  type InviteView,
  type WorkspaceFunctionId,
} from '@aivoya/contracts'
import { type Prisma, withTenantTransaction } from '@aivoya/database'

import { createOpaqueSessionToken, digestSessionToken } from '../auth/session-token.js'
import { MEMBER_PROVISIONER } from './members.service.js'
import { MemberProvisioner } from './member-provisioner.js'
import { assertSeatAvailable } from './seat-enforcement.js'

/** Default invite lifetime. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

const bytes = (value: Buffer): Uint8Array<ArrayBuffer> => Uint8Array.from(value)

/**
 * 团队邀请写入的集中执行器。
 *
 * 邀请写入需要写 invites 表并在多租户 RLS 下带上正确的 app.tenant_id/app.actor_id，
 * 与 MemberProvisioner 一致，用能 `SET LOCAL ROLE aivoya_owner` 的提权连接执行。
 * 之所以集中在这里：成员控制器（有 session 租户上下文）和管理员建站接口（全新租户、
 * 没有 session 租户上下文）都要创建邀请，二者都显式传入 tenantId 复用同一份写逻辑。
 *
 * 安全约定：原始 token 只在创建那一次通过 acceptUrl 返回，落库只存其 sha256 哈希。
 */
@Injectable()
export class InvitesService {
  constructor(
    @Inject(MEMBER_PROVISIONER) private readonly provisioner: MemberProvisioner | null,
  ) {}

  /** Create an invite row (owner tx, explicit tenantId) and return the one-time acceptUrl view. */
  async createInvite(params: {
    tenantId: string
    actorId: string
    requestId: string
    input: CreateInviteRequest
  }): Promise<InviteView> {
    const provisioner = this.requireProvisioner()
    const rawToken = createOpaqueSessionToken()
    const tokenHash = digestSessionToken(rawToken)
    const now = new Date()
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS)

    const created = await provisioner.withPrivilegedTransaction(
      { tenantId: params.tenantId, actorId: params.actorId, requestId: params.requestId },
      async (tx) => {
        // Only a NEW email consumes a net-new seat. Skip the cap when this email already
        // occupies a seat here (a live pending invite, or an active membership) — re-inviting
        // must never be blocked by the cap since it doesn't add a seat.
        const existingInvite = await tx.invite.findFirst({
          where: {
            tenantId: params.tenantId,
            email: params.input.email,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          select: { id: true },
        })
        let occupiesSeatAlready = existingInvite !== null
        if (!occupiesSeatAlready) {
          const user = await tx.user.findUnique({
            where: { emailNormalized: params.input.email },
            select: { id: true },
          })
          if (user) {
            const membershipHere = await tx.membership.findFirst({
              where: { tenantId: params.tenantId, userId: user.id, status: { not: 'REMOVED' } },
              select: { id: true },
            })
            occupiesSeatAlready = membershipHere !== null
          }
        }
        if (!occupiesSeatAlready) {
          await assertSeatAvailable(tx, params.tenantId)
        }

        return tx.invite.create({
          data: {
            tenantId: params.tenantId,
            email: params.input.email,
            displayName: params.input.displayName,
            isAdmin: params.input.isAdmin,
            functions: params.input.functions,
            tokenHash: bytes(tokenHash),
            expiresAt,
            createdById: params.actorId,
          },
          select: { id: true, email: true, displayName: true, isAdmin: true, functions: true, expiresAt: true },
        })
      },
    )

    return inviteViewSchema.parse({
      id: created.id,
      email: created.email,
      displayName: created.displayName,
      isAdmin: created.isAdmin,
      functions: created.functions as WorkspaceFunctionId[],
      expiresAt: created.expiresAt.toISOString(),
      acceptUrl: buildAcceptUrl(rawToken),
    })
  }

  /** List pending invites for a tenant (never returns acceptUrl / token). */
  async listPending(tenantId: string, actorId: string, requestId: string): Promise<InvitePending[]> {
    const rows = await withTenantTransaction({ tenantId, actorId, requestId }, (tx) =>
      tx.invite.findMany({
        // Scope by tenantId explicitly, not RLS alone: the runtime connection may
        // run as a role that bypasses row-level security (e.g. a superuser in dev),
        // in which case an RLS-only filter would leak invites across tenants.
        where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, email: true, displayName: true, isAdmin: true, functions: true, expiresAt: true },
        orderBy: { createdAt: 'desc' },
      }),
    )
    return rows.map((row) =>
      invitePendingSchema.parse({
        id: row.id,
        email: row.email,
        displayName: row.displayName,
        isAdmin: row.isAdmin,
        functions: row.functions as WorkspaceFunctionId[],
        expiresAt: row.expiresAt.toISOString(),
      }),
    )
  }

  /** Revoke a pending invite. */
  async revoke(tenantId: string, inviteId: string, actorId: string, requestId: string): Promise<void> {
    const provisioner = this.requireProvisioner()
    await provisioner.withPrivilegedTransaction(
      { tenantId, actorId, requestId },
      async (tx: Prisma.TransactionClient) => {
        const invite = await tx.invite.findFirst({ where: { id: inviteId, tenantId } })
        if (!invite) throw new NotFoundException({ code: 'INVITE_NOT_FOUND' })
        if (invite.revokedAt || invite.acceptedAt) return
        await tx.invite.update({ where: { id: inviteId }, data: { revokedAt: new Date() } })
      },
    )
  }

  private requireProvisioner(): MemberProvisioner {
    if (!this.provisioner) {
      throw new ServiceUnavailableException({ code: 'MEMBER_PROVISIONING_UNAVAILABLE' })
    }
    return this.provisioner
  }
}

/**
 * acceptUrl points at the SPA's HashRouter accept-invite route.
 *
 * WEB_ORIGIN is a bare origin (scheme://host) because it doubles as the CORS origin
 * (see bootstrap.ts) — it must NOT carry a path. When the SPA is served under a sub-path
 * (prod serves it at `/system/`), set WEB_APP_BASE_PATH to that prefix so invite links point
 * at the app rather than the marketing site at the root. Empty by default (local serves at root).
 */
export function buildAcceptUrl(rawToken: string): string {
  const origin = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3344'
  const basePath = (process.env.WEB_APP_BASE_PATH ?? '').replace(/\/+$/, '')
  return `${origin}${basePath}/#/accept-invite?token=${rawToken}`
}
