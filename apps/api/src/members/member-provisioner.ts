import argon2 from 'argon2'
import { createDatabaseClient, type DatabaseClient, type Prisma } from '@aivoya/database'

/**
 * 成员账号 provisioning 的提权执行器。
 *
 * 创建/改权限要写 users + password_credentials，而运行时 app 角色（aivoya_app）对这两张表
 * 无写权限（见 20260721091500_runtime_roles_rls / 20260819120000_password_credentials）。
 * 与 seed.ts 一致，这里用一个能 `SET LOCAL ROLE aivoya_owner` 的连接（迁移库 DSN，
 * 默认取 DATABASE_DIRECT_URL），在单个事务里以 owner 身份完成全部写入，并设置
 * app.tenant_id/app.actor_id 以满足 memberships/roles 等表的 FORCE ROW LEVEL SECURITY 隔离策略。
 *
 * 若未配置提权 DSN，则本执行器不注册（provider = null），写接口返回 503，读接口仍可用。
 */
export interface ProvisioningContext {
  tenantId: string
  actorId: string
  requestId: string
}

export class MemberProvisioner {
  private client: DatabaseClient | undefined

  constructor(private readonly databaseUrl: string) {}

  private getClient(): DatabaseClient {
    return (this.client ??= createDatabaseClient(this.databaseUrl))
  }

  async withPrivilegedTransaction<T>(
    context: ProvisioningContext,
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.getClient().$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE aivoya_owner')
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${context.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${context.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${context.requestId}, true)`
      return callback(tx)
    })
  }

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65_536,
      timeCost: 3,
      parallelism: 1,
    })
  }

  async disconnect(): Promise<void> {
    if (this.client) await this.client.$disconnect()
  }
}
