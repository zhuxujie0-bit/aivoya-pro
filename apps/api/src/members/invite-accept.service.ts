import { BadRequestException, Inject, Injectable } from '@nestjs/common'
import {
  invitePreviewSchema,
  type AcceptInviteRequest,
  type InvitePreview,
  type WorkspaceFunctionId,
} from '@aivoya/contracts'
import { getPrismaClient, SYSTEM_ACTOR_ID } from '@aivoya/database'

import { SessionService } from '../auth/session.service.js'
import { digestSessionToken } from '../auth/session-token.js'
import { applyRole } from './apply-role.js'
import { MEMBER_PROVISIONER } from './members.service.js'
import { MemberProvisioner } from './member-provisioner.js'

const bytes = (value: Buffer): Uint8Array<ArrayBuffer> => Uint8Array.from(value)

type PreviewRow = {
  tenant_name: string
  email: string
  display_name: string
  is_admin: boolean
  valid: boolean
}

type ConsumeRow = {
  id: string
  tenant_id: string
  email: string
  display_name: string
  is_admin: boolean
  functions: string[]
}

/**
 * 邀请预览 + 接受的服务端逻辑，供 auth 模块下的公开控制器调用。
 *
 * preview / consume 都走库里的 SECURITY DEFINER 函数（app_private.preview_invite /
 * app_private.consume_invite），token 永远只以 sha256 哈希传入。接受时用提权 owner 事务
 * 写 users/password_credentials/memberships，并复用 members 的 applyRole 授予角色，
 * 与 MembersService.create 保持完全一致。
 */
@Injectable()
export class InviteAcceptService {
  constructor(
    @Inject(MEMBER_PROVISIONER) private readonly provisioner: MemberProvisioner | null,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Public: hash token, look up via SECURITY DEFINER preview fn. Returns {valid:false,...} if not found. */
  async preview(rawToken: string): Promise<InvitePreview> {
    const digest = bytes(digestSessionToken(rawToken))
    const rows = await getPrismaClient().$queryRaw<
      PreviewRow[]
    >`SELECT * FROM app_private.preview_invite(${digest}::bytea)`
    const row = rows[0]
    if (!row) {
      return invitePreviewSchema.parse({
        tenantName: '',
        email: '',
        displayName: '',
        isAdmin: false,
        valid: false,
      })
    }
    return invitePreviewSchema.parse({
      tenantName: row.tenant_name,
      email: row.email,
      displayName: row.display_name,
      isAdmin: row.is_admin,
      valid: row.valid,
    })
  }

  /**
   * Public: atomically consume the invite, provision the user + membership + role, and mint a session.
   * Returns the raw session token + remember flag so the controller can set the cookie exactly like login.
   */
  async accept(
    input: AcceptInviteRequest,
    requestId: string,
  ): Promise<{ sessionToken: string; remember: boolean }> {
    if (!this.provisioner) throw new BadRequestException({ code: 'INVITE_INVALID' })
    const digest = bytes(digestSessionToken(input.token))

    // 1) Atomically mark accepted + get the invite row (0 rows == invalid/expired/revoked/consumed).
    const consumed = await getPrismaClient().$queryRaw<
      ConsumeRow[]
    >`SELECT * FROM app_private.consume_invite(${digest}::bytea)`
    const invite = consumed[0]
    if (!invite) throw new BadRequestException({ code: 'INVITE_INVALID' })

    const passwordHash = await this.provisioner.hashPassword(input.password)
    const functions = invite.functions as WorkspaceFunctionId[]

    // 2) Provision the account under an owner tx scoped to the invite's tenant.
    const { userId, membershipId } = await this.provisioner.withPrivilegedTransaction(
      { tenantId: invite.tenant_id, actorId: SYSTEM_ACTOR_ID, requestId },
      async (tx) => {
        const user = await tx.user.upsert({
          where: { emailNormalized: invite.email },
          create: {
            emailNormalized: invite.email,
            displayName: invite.display_name,
            status: 'ACTIVE',
            devCredentialHash: passwordHash,
          },
          update: { displayName: invite.display_name, status: 'ACTIVE', devCredentialHash: passwordHash },
        })
        await tx.passwordCredential.upsert({
          where: { userId: user.id },
          create: { userId: user.id, passwordHash, algorithm: 'ARGON2ID' },
          update: { passwordHash, algorithm: 'ARGON2ID' },
        })
        const membership = await tx.membership.upsert({
          where: { tenantId_userId: { tenantId: invite.tenant_id, userId: user.id } },
          create: { tenantId: invite.tenant_id, userId: user.id, status: 'ACTIVE' },
          update: { status: 'ACTIVE', suspendedAt: null, removedAt: null },
        })
        await applyRole(
          tx,
          invite.tenant_id,
          membership.id,
          user.id,
          invite.display_name,
          invite.is_admin,
          functions,
        )
        return { userId: user.id, membershipId: membership.id }
      },
    )

    // 3) Mint a remembered session.
    const issued = await this.sessions.issue({
      userId,
      tenantId: invite.tenant_id,
      membershipId,
      remember: true,
    })
    return { sessionToken: issued.token, remember: true }
  }
}
