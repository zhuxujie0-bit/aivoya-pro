import { z } from 'zod'
import { getPrismaClient, type DatabaseClient } from '../client.js'

const ActiveTenantRowSchema = z.object({ tenant_id: z.string().uuid() }).strict()

export class ActiveTenantCatalog {
  constructor(private readonly database: DatabaseClient = getPrismaClient()) {}

  async listActiveTenantIds(): Promise<string[]> {
    const rows = await this.database.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT tenant_id FROM app_private.list_active_tenant_ids()
    `
    return rows.map((row) => ActiveTenantRowSchema.parse(row).tenant_id)
  }
}
