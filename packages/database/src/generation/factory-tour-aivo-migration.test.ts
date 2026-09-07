import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const migration = readFileSync(fileURLToPath(new URL(
  '../../prisma/migrations/20260901180000_factory_tour_aivo_operation/migration.sql',
  import.meta.url,
)), 'utf8')

describe('FACTORY_TOUR Aivo operation migration contract', () => {
  it('runs as owner and grants worker update only on the complete operation tuple', () => {
    expect(migration).toMatch(/^SET ROLE aivoya_owner;/u)
    expect(migration).toMatch(/GRANT UPDATE \(\s*provider_operation_id,\s*provider_request_key_hash,\s*provider_request_fingerprint,\s*provider_profile_version\s*\) ON generation_records TO aivoya_worker;/u)
    expect(migration).toMatch(/RESET ROLE;\s*$/u)
  })

  it('installs all-or-none shape checks and a one-way RUNNING-only lifecycle fence', () => {
    expect(migration).toContain('generation_records_provider_operation_tuple_check')
    expect(migration).toMatch(/provider_request_key_hash ~ '\^\[0-9a-f\]\{64\}\$'/u)
    expect(migration).toMatch(/provider_request_fingerprint ~ '\^\[0-9a-f\]\{64\}\$'/u)
    expect(migration).toContain("OLD.status <> 'RUNNING' OR NEW.status <> 'RUNNING'")
    expect(migration).toContain('provider operation tuple is immutable')
    expect(migration).toContain("TG_OP = 'INSERT'")
    expect(migration).toMatch(/BEFORE INSERT OR UPDATE ON generation_records/u)
  })
})
