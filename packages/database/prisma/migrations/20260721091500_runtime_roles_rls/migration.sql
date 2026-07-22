SET ROLE aivoya_owner;
SET search_path TO public;

CREATE SCHEMA IF NOT EXISTS app_private AUTHORIZATION aivoya_owner;
GRANT USAGE, CREATE ON SCHEMA app_private TO aivoya_auth_definer;

CREATE OR REPLACE FUNCTION app_private.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_private.current_actor_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.actor_id', true), '')::uuid
$$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenants_isolation ON tenants
  USING (id = app_private.current_tenant_id())
  WITH CHECK (id = app_private.current_tenant_id());

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY memberships_isolation ON memberships
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY roles_isolation ON roles
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY role_permissions_isolation ON role_permissions
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE membership_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_roles FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_roles_isolation ON membership_roles
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO aivoya_migrator;
GRANT USAGE ON SCHEMA public, app_private TO aivoya_app, aivoya_worker;
GRANT SELECT (id, email_normalized, display_name, status, locale, created_at, updated_at, version)
  ON users TO aivoya_app, aivoya_worker;
GRANT SELECT ON permissions TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, memberships, roles, role_permissions, membership_roles
  TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON sessions TO aivoya_app, aivoya_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aivoya_app, aivoya_worker;

ALTER DEFAULT PRIVILEGES FOR ROLE aivoya_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aivoya_app, aivoya_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE aivoya_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO aivoya_app, aivoya_worker;

RESET search_path;
RESET ROLE;
