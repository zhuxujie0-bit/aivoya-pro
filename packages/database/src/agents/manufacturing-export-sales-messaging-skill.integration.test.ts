import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'

import { getPostgres16Fixture } from '../testing/index.js'

describe('manufacturing-export sales messaging Skill migration', () => {
  let admin: Client

  beforeAll(async () => {
    admin = new Client({ connectionString: getPostgres16Fixture().urls.admin })
    await admin.connect()
  })

  afterAll(async () => admin.end())

  it('adds only the declared Zhibi Skill ID to the durable runtime constraint', async () => {
    const result = await admin.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(constraint_row.oid) AS definition
       FROM pg_constraint AS constraint_row
       JOIN pg_class AS table_row ON table_row.oid = constraint_row.conrelid
       JOIN pg_namespace AS namespace_row ON namespace_row.oid = table_row.relnamespace
       WHERE namespace_row.nspname = 'public'
         AND table_row.relname = 'agent_skill_runs'
         AND constraint_row.conname = 'agent_skill_runs_skill_id_check'`,
    )

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.definition).toContain('zhibi/manufacturing-export-sales-messaging')
    expect(result.rows[0]!.definition).not.toContain('zhibi/manufacturing-export-sales-teleport')
  })
})
