DO $$
DECLARE
  migrator_password text := current_setting('aivoya.bootstrap_migrator_password', true);
  app_password text := current_setting('aivoya.bootstrap_app_password', true);
  worker_password text := current_setting('aivoya.bootstrap_worker_password', true);
BEGIN
  IF migrator_password IS NULL OR app_password IS NULL OR worker_password IS NULL THEN
    RAISE EXCEPTION 'runtime role passwords must be supplied by the operator';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aivoya_owner') THEN
    CREATE ROLE aivoya_owner;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aivoya_auth_definer') THEN
    CREATE ROLE aivoya_auth_definer;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aivoya_migrator') THEN
    CREATE ROLE aivoya_migrator;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aivoya_app') THEN
    CREATE ROLE aivoya_app;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aivoya_worker') THEN
    CREATE ROLE aivoya_worker;
  END IF;

  ALTER ROLE aivoya_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  ALTER ROLE aivoya_auth_definer NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  ALTER ROLE aivoya_migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION INHERIT;
  ALTER ROLE aivoya_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  ALTER ROLE aivoya_worker LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  EXECUTE format('ALTER ROLE aivoya_migrator PASSWORD %L', migrator_password);
  EXECUTE format('ALTER ROLE aivoya_app PASSWORD %L', app_password);
  EXECUTE format('ALTER ROLE aivoya_worker PASSWORD %L', worker_password);
END
$$;

GRANT aivoya_owner, aivoya_auth_definer TO aivoya_migrator;
GRANT CONNECT ON DATABASE aivoya TO aivoya_migrator, aivoya_app, aivoya_worker;
GRANT CREATE ON DATABASE aivoya TO aivoya_owner;
ALTER SCHEMA public OWNER TO aivoya_owner;
GRANT USAGE, CREATE ON SCHEMA public TO aivoya_owner;
GRANT USAGE, CREATE ON SCHEMA public TO aivoya_migrator;
GRANT USAGE ON SCHEMA public TO aivoya_app, aivoya_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE aivoya_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aivoya_app, aivoya_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE aivoya_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO aivoya_app, aivoya_worker;

DO $$
DECLARE
  owner_oid oid;
  object_record record;
BEGIN
  SELECT oid
  INTO owner_oid
  FROM pg_roles
  WHERE rolname = 'aivoya_owner';

  IF owner_oid IS NULL THEN
    RAISE EXCEPTION 'aivoya_owner role must exist before converging object ownership';
  END IF;

  FOR object_record IN
    SELECT
      c.relname,
      n.nspname,
      c.relkind
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'f', 'v', 'm', 'S')
      AND c.relowner <> owner_oid
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend AS d
        WHERE d.classid = 'pg_class'::regclass
          AND d.objid = c.oid
          AND d.deptype = 'e'
      )
    ORDER BY CASE c.relkind
      WHEN 'S' THEN 1
      WHEN 'r' THEN 2
      WHEN 'p' THEN 2
      WHEN 'f' THEN 2
      WHEN 'v' THEN 3
      WHEN 'm' THEN 3
    END, c.relname
  LOOP
    CASE object_record.relkind
      WHEN 'S' THEN
        EXECUTE format(
          'ALTER SEQUENCE %I.%I OWNER TO %I',
          object_record.nspname,
          object_record.relname,
          'aivoya_owner'
        );
      WHEN 'v' THEN
        EXECUTE format(
          'ALTER VIEW %I.%I OWNER TO %I',
          object_record.nspname,
          object_record.relname,
          'aivoya_owner'
        );
      WHEN 'm' THEN
        EXECUTE format(
          'ALTER MATERIALIZED VIEW %I.%I OWNER TO %I',
          object_record.nspname,
          object_record.relname,
          'aivoya_owner'
        );
      ELSE
        EXECUTE format(
          'ALTER TABLE %I.%I OWNER TO %I',
          object_record.nspname,
          object_record.relname,
          'aivoya_owner'
        );
    END CASE;
  END LOOP;

  FOR object_record IN
    SELECT
      p.oid,
      p.proname,
      n.nspname,
      p.prokind,
      pg_get_function_identity_arguments(p.oid) AS identity_arguments
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind IN ('f', 'p')
      AND p.proowner <> owner_oid
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend AS d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
    ORDER BY p.proname, p.oid
  LOOP
    EXECUTE format(
      'ALTER %s %I.%I(%s) OWNER TO %I',
      CASE object_record.prokind
        WHEN 'p' THEN 'PROCEDURE'
        ELSE 'FUNCTION'
      END,
      object_record.nspname,
      object_record.proname,
      object_record.identity_arguments,
      'aivoya_owner'
    );
  END LOOP;
END
$$;

DO $$
DECLARE
  object_record record;
BEGIN
  FOR object_record IN
    SELECT
      c.relname,
      n.nspname,
      c.relkind
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'f', 'v', 'm', 'S')
      -- Prisma migration metadata remains owned and managed by the migrator.
      AND c.relname <> '_prisma_migrations'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend AS d
        WHERE d.classid = 'pg_class'::regclass
          AND d.objid = c.oid
          AND d.deptype = 'e'
      )
    ORDER BY CASE c.relkind
      WHEN 'S' THEN 1
      WHEN 'r' THEN 2
      WHEN 'p' THEN 2
      WHEN 'f' THEN 2
      WHEN 'v' THEN 3
      WHEN 'm' THEN 3
    END, c.relname
  LOOP
    CASE object_record.relkind
      WHEN 'S' THEN
        EXECUTE format(
          'GRANT USAGE, SELECT ON SEQUENCE %I.%I TO aivoya_app, aivoya_worker',
          object_record.nspname,
          object_record.relname
        );
      ELSE
        EXECUTE format(
          'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO aivoya_app, aivoya_worker',
          object_record.nspname,
          object_record.relname
        );
    END CASE;
  END LOOP;
END
$$;
