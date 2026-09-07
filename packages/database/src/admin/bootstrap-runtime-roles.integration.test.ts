import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bootstrapRuntimeRoles } from './bootstrap-runtime-roles.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'

describe('runtime role bootstrap ownership convergence', () => {
  let fixture: Postgres16Fixture
  let admin: Client
  let publicRelationNames: string[]
  let privateSchemaName: string
  let privateRelationName: string
  let functionName: string
  let procedureName: string
  let extensionFunctionBefore: RoutineOwner
  let ownerRelationBefore: string
  let sequenceName: string

  beforeAll(async () => {
    fixture = getPostgres16Fixture()
    admin = new Client({ connectionString: fixture.urls.admin })
    await admin.connect()

    const suffix = randomUUID().replaceAll('-', '')
    const tableName = `bootstrap_owned_table_${suffix}`
    const viewName = `bootstrap_owned_view_${suffix}`
    const materializedViewName = `bootstrap_owned_matview_${suffix}`
    sequenceName = `bootstrap_owned_sequence_${suffix}`
    const ownerTableName = `bootstrap_owner_table_${suffix}`
    privateRelationName = `bootstrap_private_table_${suffix}`
    functionName = `bootstrap_owned_function_${suffix}`
    procedureName = `bootstrap_owned_procedure_${suffix}`
    privateSchemaName = `app_private_${suffix}`
    publicRelationNames = [tableName, viewName, materializedViewName, sequenceName, ownerTableName]

    await admin.query(`
      CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
      CREATE SCHEMA ${quoteIdentifier(privateSchemaName)} AUTHORIZATION aivoya_migrator;
      SET ROLE aivoya_migrator;
      CREATE TABLE public.${quoteIdentifier(tableName)} (id integer PRIMARY KEY);
      CREATE VIEW public.${quoteIdentifier(viewName)} AS SELECT id FROM public.${quoteIdentifier(tableName)};
      CREATE MATERIALIZED VIEW public.${quoteIdentifier(materializedViewName)} AS SELECT id FROM public.${quoteIdentifier(tableName)};
      CREATE SEQUENCE public.${quoteIdentifier(sequenceName)};
      CREATE FUNCTION public.${quoteIdentifier(functionName)}() RETURNS integer LANGUAGE sql IMMUTABLE AS 'SELECT 1';
      CREATE PROCEDURE public.${quoteIdentifier(procedureName)}() LANGUAGE sql AS 'SELECT 1';
      CREATE TABLE ${quoteIdentifier(privateSchemaName)}.${quoteIdentifier(privateRelationName)} (id integer PRIMARY KEY);
      RESET ROLE;
      SET ROLE aivoya_owner;
      CREATE TABLE public.${quoteIdentifier(ownerTableName)} (id integer PRIMARY KEY);
      RESET ROLE;
    `)

    extensionFunctionBefore = await getRoutineOwner(admin, 'public.similarity(text,text)')
    expect(extensionFunctionBefore.extensionMember).toBe(true)
    expect(extensionFunctionBefore.owner).not.toBe('aivoya_owner')

    const relationOwnersBefore = await getRelationOwners(admin, publicRelationNames)
    expect(relationOwnersBefore.get(ownerTableName)).toBe('aivoya_owner')
    ownerRelationBefore = relationOwnersBefore.get(ownerTableName)!
    expect(publicRelationNames
      .filter((name) => name !== ownerTableName)
      .map((name) => relationOwnersBefore.get(name))).toEqual(
      Array.from({ length: publicRelationNames.length - 1 }, () => 'aivoya_migrator'),
    )
    expect((await getRelationOwners(admin, [privateRelationName], privateSchemaName)).get(privateRelationName)).toBe('aivoya_migrator')
  })

  afterAll(async () => {
    await admin?.end()
  })

  it('grants runtime roles access to existing public objects created by a legacy role', async () => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16)
    const legacyTableNames = [
      `bootstrap_existing_access_table_${suffix}`,
      `bootstrap_existing_access_table_two_${suffix}`,
    ]
    const legacySequenceName = `bootstrap_existing_access_sequence_${suffix}`

    await admin.query(`
      SET ROLE aivoya_migrator;
      CREATE TABLE public.${quoteIdentifier(legacyTableNames[0]!)} (id integer PRIMARY KEY);
      CREATE TABLE public.${quoteIdentifier(legacyTableNames[1]!)} (id integer PRIMARY KEY);
      CREATE SEQUENCE public.${quoteIdentifier(legacySequenceName)};
      RESET ROLE;
    `)

    for (const role of runtimeRoles) {
      for (const name of legacyTableNames) {
        expect(await getTablePrivileges(admin, role, name)).toMatchObject(fullTablePrivileges(false))
      }
      expect(await getSequencePrivileges(admin, role, legacySequenceName)).toEqual({ usage: false, select: false, update: false })
    }

    expect((await getRelationOwners(admin, legacyTableNames)).get(legacyTableNames[0]!)).toBe('aivoya_migrator')
    expect((await getRelationOwners(admin, [legacySequenceName])).get(legacySequenceName)).toBe('aivoya_migrator')

    await runBootstrap(fixture)

    expect((await getRelationOwners(admin, legacyTableNames)).get(legacyTableNames[0]!)).toBe('aivoya_owner')
    expect((await getRelationOwners(admin, legacyTableNames)).get(legacyTableNames[1]!)).toBe('aivoya_owner')
    expect((await getRelationOwners(admin, [legacySequenceName])).get(legacySequenceName)).toBe('aivoya_owner')

    for (const role of runtimeRoles) {
      for (const name of legacyTableNames) {
        expect(await getTablePrivileges(admin, role, name)).toMatchObject(fullTablePrivileges(true))
      }
      expect(await getSequencePrivileges(admin, role, legacySequenceName)).toEqual({ usage: true, select: true, update: false })
      expect(await getTablePrivileges(admin, role, privateRelationName, privateSchemaName)).toMatchObject(fullTablePrivileges(false))
      expect(await getTablePrivileges(admin, role, '_prisma_migrations')).toMatchObject({
        insert: false,
        update: false,
        delete: false,
        truncate: false,
        references: false,
        trigger: false,
      })
    }

    const privilegesAfterFirstBootstrap = await getRuntimeObjectPrivilegeSnapshot(admin, legacyTableNames[0]!, legacySequenceName)
    await runBootstrap(fixture)
    expect(await getRuntimeObjectPrivilegeSnapshot(admin, legacyTableNames[0]!, legacySequenceName)).toEqual(privilegesAfterFirstBootstrap)
    expect((await getRoutineOwner(admin, 'public.similarity(text,text)')).owner).toBe(extensionFunctionBefore.owner)
  })

  it('converges public tables, views, materialized views, sequences, functions, and procedures', async () => {
    await runBootstrap(fixture)

    const relationOwners = await getRelationOwners(admin, publicRelationNames)
    expect(Object.fromEntries(relationOwners)).toEqual(Object.fromEntries(publicRelationNames.map((name) => [name, 'aivoya_owner'])))
    expect(relationOwners.get(publicRelationNames.at(-1)!)).toBe(ownerRelationBefore)

    expect((await getRoutineOwner(admin, `public.${functionName}()`)).owner).toBe('aivoya_owner')
    expect((await getRoutineOwner(admin, `public.${procedureName}()`)).owner).toBe('aivoya_owner')
    expect((await getRelationOwners(admin, [privateRelationName], privateSchemaName)).get(privateRelationName)).toBe('aivoya_migrator')

    for (const role of runtimeRoles) {
      for (const name of publicRelationNames.filter((relationName) => relationName !== sequenceName)) {
        expect(await getTablePrivileges(admin, role, name)).toMatchObject(fullTablePrivileges(true))
      }
      expect(await getSequencePrivileges(admin, role, sequenceName)).toEqual({ usage: true, select: true, update: false })
    }

    const extensionFunctionAfter = await getRoutineOwner(admin, 'public.similarity(text,text)')
    expect(extensionFunctionAfter).toEqual(extensionFunctionBefore)

  })

  it('is idempotent and leaves already-owned, private-schema, and extension objects unchanged', async () => {
    await runBootstrap(fixture)

    const ownersAfterFirstBootstrap = await getOwnershipSnapshot(admin, publicRelationNames, privateRelationName, functionName, procedureName, privateSchemaName)
    await runBootstrap(fixture)
    const ownersAfterSecondBootstrap = await getOwnershipSnapshot(admin, publicRelationNames, privateRelationName, functionName, procedureName, privateSchemaName)
    expect(ownersAfterSecondBootstrap).toEqual(ownersAfterFirstBootstrap)
    expect((await getRoutineOwner(admin, 'public.similarity(text,text)')).owner).toBe(extensionFunctionBefore.owner)
  })
})

interface RoutineOwner {
  readonly oid: string
  readonly owner: string
  readonly extensionMember: boolean
}

interface TablePrivileges {
  readonly select: boolean
  readonly insert: boolean
  readonly update: boolean
  readonly delete: boolean
  readonly truncate: boolean
  readonly references: boolean
  readonly trigger: boolean
}

interface SequencePrivileges {
  readonly usage: boolean
  readonly select: boolean
  readonly update: boolean
}

const runtimeRoles = ['aivoya_app', 'aivoya_worker'] as const

interface OwnershipSnapshot {
  readonly relations: Array<{ name: string; owner: string }>
  readonly function: RoutineOwner
  readonly procedure: RoutineOwner
  readonly privateRelation: { name: string; owner: string }
}

async function runBootstrap(fixture: Postgres16Fixture): Promise<void> {
  await bootstrapRuntimeRoles({
    databaseUrl: fixture.urls.admin,
    migratorPassword: passwordFromUrl(fixture.urls.migrator),
    appPassword: passwordFromUrl(fixture.urls.app),
    workerPassword: passwordFromUrl(fixture.urls.worker),
  })
}

function passwordFromUrl(databaseUrl: string): string {
  return decodeURIComponent(new URL(databaseUrl).password)
}

async function getRelationOwners(client: Client, names: readonly string[], schema = 'public'): Promise<Map<string, string>> {
  const result = await client.query<{ name: string; owner: string }>(
    `SELECT c.relname AS name, pg_get_userbyid(c.relowner) AS owner
     FROM pg_class AS c
     JOIN pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname = ANY($2::text[])
     ORDER BY c.relname`,
    [schema, names],
  )
  return new Map(result.rows.map((row) => [row.name, row.owner]))
}

async function getTablePrivileges(client: Client, role: string, name: string, schema = 'public'): Promise<TablePrivileges> {
  const qualifiedName = quoteQualifiedIdentifier(schema, name)
  const result = await client.query<TablePrivileges>(
    `SELECT has_table_privilege($1, $2, 'SELECT') AS "select",
            has_table_privilege($1, $2, 'INSERT') AS "insert",
            has_table_privilege($1, $2, 'UPDATE') AS "update",
            has_table_privilege($1, $2, 'DELETE') AS "delete",
            has_table_privilege($1, $2, 'TRUNCATE') AS "truncate",
            has_table_privilege($1, $2, 'REFERENCES') AS "references",
            has_table_privilege($1, $2, 'TRIGGER') AS "trigger"`,
    [role, qualifiedName],
  )
  const privileges = result.rows[0]
  if (!privileges) throw new Error(`table privileges not found: ${schema}.${name}`)
  return privileges
}

async function getSequencePrivileges(client: Client, role: string, name: string, schema = 'public'): Promise<SequencePrivileges> {
  const qualifiedName = quoteQualifiedIdentifier(schema, name)
  const result = await client.query<SequencePrivileges>(
    `SELECT has_sequence_privilege($1, $2, 'USAGE') AS "usage",
            has_sequence_privilege($1, $2, 'SELECT') AS "select",
            has_sequence_privilege($1, $2, 'UPDATE') AS "update"`,
    [role, qualifiedName],
  )
  const privileges = result.rows[0]
  if (!privileges) throw new Error(`sequence privileges not found: ${schema}.${name}`)
  return privileges
}

function fullTablePrivileges(granted: boolean): TablePrivileges {
  return {
    select: granted,
    insert: granted,
    update: granted,
    delete: granted,
    truncate: false,
    references: false,
    trigger: false,
  }
}

async function getRuntimeObjectPrivilegeSnapshot(client: Client, tableName: string, sequenceName: string): Promise<Record<string, { table: TablePrivileges; sequence: SequencePrivileges }>> {
  return Object.fromEntries(await Promise.all(runtimeRoles.map(async (role) => [
    role,
    {
      table: await getTablePrivileges(client, role, tableName),
      sequence: await getSequencePrivileges(client, role, sequenceName),
    },
  ])))
}

async function getRoutineOwner(client: Client, signature: string): Promise<RoutineOwner> {
  const result = await client.query<RoutineOwner>(
    `SELECT p.oid::text AS oid,
            pg_get_userbyid(p.proowner) AS owner,
            EXISTS (
              SELECT 1
              FROM pg_depend AS d
              WHERE d.classid = 'pg_proc'::regclass
                AND d.objid = p.oid
                AND d.deptype = 'e'
            ) AS "extensionMember"
     FROM pg_proc AS p
     WHERE p.oid = to_regprocedure($1)`,
    [signature],
  )
  const routine = result.rows[0]
  if (!routine) throw new Error(`routine not found: ${signature}`)
  return routine
}

async function getOwnershipSnapshot(
  client: Client,
  publicRelationNames: readonly string[],
  privateRelationName: string,
  functionName: string,
  procedureName: string,
  privateSchemaName: string,
): Promise<OwnershipSnapshot> {
  const relationOwners = await getRelationOwners(client, publicRelationNames)
  const privateOwner = (await getRelationOwners(client, [privateRelationName], privateSchemaName)).get(privateRelationName)
  if (!privateOwner) throw new Error(`private relation not found: ${privateSchemaName}.${privateRelationName}`)
  return {
    relations: [...relationOwners].map(([name, owner]) => ({ name, owner })),
    function: await getRoutineOwner(client, `public.${functionName}()`),
    procedure: await getRoutineOwner(client, `public.${procedureName}()`),
    privateRelation: { name: privateRelationName, owner: privateOwner },
  }
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function quoteQualifiedIdentifier(schema: string, name: string): string {
  return `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`
}
