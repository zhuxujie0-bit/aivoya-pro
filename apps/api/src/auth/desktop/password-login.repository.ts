import { Injectable } from '@nestjs/common'
import { getPrismaClient } from '@aivoya/database'
import { z } from 'zod'

const PasswordLoginIdentityRowSchema = z.object({
  user_id: z.string().uuid(),
  user_status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']),
  // app_private.resolve_password_login_identity() 返回的列是 password_hash + algorithm
  // （与 password_credentials 表一致）。此前这里写作 credential_hash，字段缺失导致
  // Zod 解析抛错 → 桌面端登录对**已存在的账号**一律返回 500，登录彻底不可用。
  password_hash: z.string().min(1).nullable(),
  algorithm: z.enum(['ARGON2ID']).nullable(),
  membership_id: z.string().uuid().nullable(),
  membership_status: z.enum(['ACTIVE', 'SUSPENDED', 'REMOVED']).nullable(),
  tenant_id: z.string().uuid().nullable(),
  tenant_slug: z.string().min(1).max(63).nullable(),
  tenant_status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']).nullable(),
})

export type PasswordLoginIdentityRow = z.infer<typeof PasswordLoginIdentityRowSchema>

@Injectable()
export class PasswordLoginRepository {
  async resolve(email: string): Promise<PasswordLoginIdentityRow[]> {
    const rows = await getPrismaClient().$queryRaw<PasswordLoginIdentityRow[]>`
      SELECT * FROM app_private.resolve_password_login_identity(${email})
    `
    return PasswordLoginIdentityRowSchema.array().parse(rows)
  }
}
