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
