SET ROLE aivoya_owner;
SET search_path TO public;

CREATE TYPE "PasswordCredentialAlgorithm" AS ENUM ('ARGON2ID');

CREATE TABLE "password_credentials" (
    "user_id" UUID NOT NULL,
    "password_hash" TEXT NOT NULL,
    "algorithm" "PasswordCredentialAlgorithm" NOT NULL DEFAULT 'ARGON2ID',
    "version" INTEGER NOT NULL DEFAULT 1,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_credentials_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "password_credentials_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "password_credentials_password_hash_argon2id_check"
      CHECK ("password_hash" LIKE '$argon2id$%')
);

ALTER TABLE "password_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_credentials" FORCE ROW LEVEL SECURITY;
CREATE POLICY "password_credentials_auth_definer_read" ON "password_credentials"
  FOR SELECT TO aivoya_auth_definer USING (true);
CREATE POLICY "password_credentials_owner_write" ON "password_credentials"
  FOR ALL TO aivoya_owner USING (true) WITH CHECK (true);

REVOKE ALL ON "password_credentials" FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT ON "password_credentials" TO aivoya_auth_definer;

DROP FUNCTION IF EXISTS app_private.resolve_password_login_identity(text);
DROP TYPE IF EXISTS app_private.password_login_identity_row;

CREATE TYPE app_private.password_login_identity_row AS (
    user_id uuid,
    user_status text,
    password_hash text,
    algorithm text,
    membership_id uuid,
    membership_status text,
    tenant_id uuid,
    tenant_slug text,
    tenant_status text
);

GRANT USAGE ON SCHEMA public TO aivoya_auth_definer;
GRANT SELECT ON users, tenants, memberships TO aivoya_auth_definer;

SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.resolve_password_login_identity(p_email text)
RETURNS SETOF app_private.password_login_identity_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    u.id,
    u.status::text,
    pc.password_hash,
    pc.algorithm::text,
    m.id,
    m.status::text,
    t.id,
    t.slug,
    t.status::text
  )::app_private.password_login_identity_row
  FROM public.users u
  JOIN public.password_credentials pc ON pc.user_id = u.id
  LEFT JOIN public.memberships m ON m.user_id = u.id
  LEFT JOIN public.tenants t ON t.id = m.tenant_id
  WHERE u.email_normalized = lower(trim(p_email))
$$;

REVOKE ALL ON FUNCTION app_private.resolve_password_login_identity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.resolve_password_login_identity(text) TO aivoya_app;

RESET check_function_bodies;
RESET search_path;
RESET ROLE;
