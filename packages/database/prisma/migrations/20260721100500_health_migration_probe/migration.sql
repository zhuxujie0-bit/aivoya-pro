SET ROLE aivoya_owner;

-- Prisma migrate dev soft-resets the public schema of a caller-provided shadow
-- database, while custom schemas can survive between its replay passes.
CREATE TABLE IF NOT EXISTS app_private.schema_version (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  migration_name text NOT NULL
);

INSERT INTO app_private.schema_version (singleton, migration_name)
VALUES (true, '20260721100500_health_migration_probe')
ON CONFLICT (singleton) DO UPDATE
SET migration_name = EXCLUDED.migration_name;

REVOKE ALL ON app_private.schema_version FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT ON app_private.schema_version TO aivoya_app, aivoya_worker;

RESET ROLE;
