import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  new URL('../prisma/migrations/20260812160000_desktop_lead_collector/migration.sql', import.meta.url),
  'utf8',
)
const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8')

describe('desktop lead migration compatibility', () => {
  it('uses isolated physical tables instead of legacy lead tables', () => {
    expect(migration).toMatch(/CREATE TABLE desktop_leads\s*\(/u)
    expect(migration).toMatch(/CREATE TABLE desktop_lead_sources\s*\(/u)
    expect(migration).toMatch(/CREATE TABLE desktop_lead_evidence\s*\(/u)
    expect(migration).not.toMatch(/CREATE TABLE leads\s*\(/u)
    expect(migration).not.toMatch(/CREATE TABLE lead_sources\s*\(/u)
    expect(migration).not.toMatch(/CREATE TABLE lead_evidence\s*\(/u)
    expect(migration).not.toMatch(/(?:DROP|ALTER TABLE)\s+(?:leads|lead_sources|lead_evidence)\b/iu)
  })

  it('points desktop foreign keys, RLS, and grants at isolated tables', () => {
    expect(migration).toMatch(/REFERENCES desktop_leads\(tenant_id, id\)/u)
    expect(migration).toMatch(/'desktop_leads'/u)
    expect(migration).toMatch(/'desktop_lead_sources'/u)
    expect(migration).toMatch(/'desktop_lead_evidence'/u)
    expect(migration).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON desktop_leads/u)
  })

  it('keeps Prisma model names stable while mapping to isolated physical tables', () => {
    expect(schema).toMatch(/model Lead \{[\s\S]*?@@map\("desktop_leads"\)/u)
    expect(schema).toMatch(/model LeadSource \{[\s\S]*?@@map\("desktop_lead_sources"\)/u)
    expect(schema).toMatch(/model LeadEvidence \{[\s\S]*?@@map\("desktop_lead_evidence"\)/u)
  })

  it('keeps every declared constraint name within PostgreSQL limits', () => {
    for (const name of migration.matchAll(/CONSTRAINT\s+([A-Za-z0-9_]+)/gu)) {
      expect(name[1].length, name[1]).toBeLessThanOrEqual(63)
    }
  })
})
