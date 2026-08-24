SET ROLE aivoya_owner;

ALTER TABLE users RENAME COLUMN dev_credential_hash TO credential_hash;

CREATE TYPE "LeadImportBatchStatus" AS ENUM ('PREVIEWED', 'COMPLETED', 'EXPIRED');
CREATE TYPE "LeadContactKind" AS ENUM (
  'EMAIL', 'PHONE', 'CONTACT_PAGE', 'LINKEDIN', 'FACEBOOK',
  'INSTAGRAM', 'YOUTUBE', 'X', 'WHATSAPP'
);

CREATE TABLE desktop_access_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  expires_at timestamptz(6) NOT NULL,
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX desktop_access_tokens_session_id_expires_at_idx
  ON desktop_access_tokens(session_id, expires_at);

CREATE TABLE desktop_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  display_name varchar(240) NOT NULL,
  legal_name varchar(240),
  normalized_name varchar(240) NOT NULL,
  company_roles text[] NOT NULL DEFAULT ARRAY[]::text[],
  description text,
  primary_domain varchar(253),
  website_url text,
  country varchar(80),
  region varchar(120),
  city varchar(120),
  address text,
  normalized_address text,
  latitude decimal(9,6),
  longitude decimal(9,6),
  relevance_reason text,
  confidence decimal(5,4) NOT NULL DEFAULT 0,
  manual_fields text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_by_id uuid NOT NULL,
  updated_by_id uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz(6) NOT NULL,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT desktop_leads_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT desktop_leads_coordinates_pair_check CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT desktop_leads_confidence_check CHECK (confidence >= 0 AND confidence <= 1)
);
CREATE UNIQUE INDEX desktop_leads_tenant_id_primary_domain_key
  ON desktop_leads(tenant_id, primary_domain) WHERE primary_domain IS NOT NULL;
CREATE INDEX desktop_leads_tenant_id_updated_at_id_idx ON desktop_leads(tenant_id, updated_at DESC, id DESC);
CREATE INDEX desktop_leads_tenant_id_normalized_name_idx ON desktop_leads(tenant_id, normalized_name);

CREATE TABLE lead_contact_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  kind "LeadContactKind" NOT NULL,
  value text NOT NULL,
  normalized_value text NOT NULL,
  label varchar(120),
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT lead_contact_points_lead_fkey FOREIGN KEY (tenant_id, lead_id)
    REFERENCES desktop_leads(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT lead_contact_points_tenant_id_lead_id_kind_normalized_value_key
    UNIQUE (tenant_id, lead_id, kind, normalized_value)
);
CREATE INDEX lead_contact_points_tenant_id_kind_normalized_value_idx
  ON lead_contact_points(tenant_id, kind, normalized_value);

CREATE TABLE lead_external_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  provider varchar(40) NOT NULL,
  external_id varchar(512) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT lead_external_identities_lead_fkey FOREIGN KEY (tenant_id, lead_id)
    REFERENCES desktop_leads(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT lead_external_identities_tenant_id_provider_external_id_key
    UNIQUE (tenant_id, provider, external_id)
);
CREATE INDEX lead_external_identities_tenant_id_lead_id_idx
  ON lead_external_identities(tenant_id, lead_id);

CREATE TABLE desktop_lead_sources (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  provider varchar(40) NOT NULL,
  source_url text NOT NULL,
  query varchar(500),
  page_title varchar(500),
  collected_at timestamptz(6) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT desktop_lead_sources_lead_fkey FOREIGN KEY (tenant_id, lead_id)
    REFERENCES desktop_leads(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT desktop_lead_sources_tenant_id_id_key UNIQUE (tenant_id, id)
);
CREATE INDEX desktop_lead_sources_tenant_id_lead_id_collected_at_idx
  ON desktop_lead_sources(tenant_id, lead_id, collected_at DESC);

CREATE TABLE desktop_lead_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  field varchar(64) NOT NULL,
  value text NOT NULL,
  source_url text NOT NULL,
  page_title varchar(500) NOT NULL,
  collected_at timestamptz(6) NOT NULL,
  method varchar(40) NOT NULL,
  excerpt varchar(500) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT desktop_lead_evidence_lead_fkey FOREIGN KEY (tenant_id, lead_id)
    REFERENCES desktop_leads(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX desktop_lead_evidence_tenant_id_lead_id_field_idx
  ON desktop_lead_evidence(tenant_id, lead_id, field);

CREATE TABLE lead_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  client_batch_id uuid NOT NULL,
  request_hash char(64) NOT NULL,
  status "LeadImportBatchStatus" NOT NULL DEFAULT 'PREVIEWED',
  expires_at timestamptz(6) NOT NULL,
  completed_at timestamptz(6),
  result jsonb,
  created_by_id uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT lead_import_batches_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT lead_import_batches_tenant_id_client_batch_id_key UNIQUE (tenant_id, client_batch_id)
);
CREATE INDEX lead_import_batches_tenant_id_status_expires_at_idx
  ON lead_import_batches(tenant_id, status, expires_at);

CREATE TABLE lead_import_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  candidate_id uuid NOT NULL,
  candidate jsonb NOT NULL,
  disposition varchar(24) NOT NULL,
  match_lead_id uuid,
  conflicts jsonb NOT NULL DEFAULT '[]'::jsonb,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  committed_lead_id uuid,
  commit_result jsonb,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT lead_import_items_batch_fkey FOREIGN KEY (tenant_id, batch_id)
    REFERENCES lead_import_batches(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT lead_import_items_tenant_id_batch_id_candidate_id_key
    UNIQUE (tenant_id, batch_id, candidate_id)
);
CREATE INDEX lead_import_items_tenant_id_match_lead_id_idx
  ON lead_import_items(tenant_id, match_lead_id);

DO $rls$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'desktop_leads', 'lead_contact_points', 'lead_external_identities',
    'desktop_lead_sources', 'desktop_lead_evidence', 'lead_import_batches', 'lead_import_items'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id())',
      table_name
    );
  END LOOP;
END;
$rls$;

REVOKE ALL ON desktop_access_tokens, desktop_leads, lead_contact_points,
  lead_external_identities, desktop_lead_sources, desktop_lead_evidence,
  lead_import_batches, lead_import_items FROM aivoya_app, aivoya_worker;

GRANT SELECT, INSERT, UPDATE, DELETE ON desktop_leads, lead_contact_points,
  lead_external_identities, desktop_lead_sources, desktop_lead_evidence,
  lead_import_batches, lead_import_items TO aivoya_app;

GRANT USAGE ON SCHEMA public TO aivoya_auth_definer;
GRANT SELECT ON users, tenants, memberships, roles, role_permissions,
  membership_roles, sessions, desktop_access_tokens TO aivoya_auth_definer;
GRANT INSERT, UPDATE ON desktop_access_tokens TO aivoya_auth_definer;

DROP FUNCTION IF EXISTS app_private.resolve_dev_login_identity(text);

DO $$
BEGIN
  CREATE TYPE app_private.password_login_identity_row AS (
    user_id uuid,
    user_status text,
    credential_hash text,
    membership_id uuid,
    membership_status text,
    tenant_id uuid,
    tenant_slug text,
    tenant_status text
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE app_private.desktop_access_principal_row AS (
    user_id uuid,
    session_id uuid,
    access_token_id uuid,
    tenant_id uuid,
    membership_id uuid,
    email text,
    display_name text,
    locale text,
    tenant_slug text,
    tenant_name text,
    tenant_timezone text,
    tenant_locale text,
    roles text[],
    permissions text[],
    access_expires_at timestamptz,
    session_expires_at timestamptz
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;

RESET ROLE;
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
    u.id, u.status::text, u.credential_hash, m.id, m.status::text,
    t.id, t.slug, t.status::text
  )::app_private.password_login_identity_row
  FROM public.users u
  LEFT JOIN public.memberships m ON m.user_id = u.id
  LEFT JOIN public.tenants t ON t.id = m.tenant_id
  WHERE u.email_normalized = lower(trim(p_email))
$$;

CREATE OR REPLACE FUNCTION app_private.resolve_dev_login_identity(p_email text)
RETURNS SETOF app_private.dev_login_identity_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    row.user_id, row.user_status, row.credential_hash, row.membership_id,
    row.membership_status, row.tenant_id, row.tenant_slug, row.tenant_status
  )::app_private.dev_login_identity_row
  FROM app_private.resolve_password_login_identity(p_email) AS row
$$;

CREATE OR REPLACE FUNCTION app_private.resolve_desktop_access_principal(p_token_hash bytea)
RETURNS SETOF app_private.desktop_access_principal_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    u.id, s.id, dat.id, t.id, m.id, u.email_normalized, u.display_name,
    u.locale, t.slug, t.name, t.timezone, t.locale,
    COALESCE(array_agg(DISTINCT r.key) FILTER (WHERE r.key IS NOT NULL), ARRAY[]::text[]),
    COALESCE(array_agg(DISTINCT rp.permission_key) FILTER (WHERE rp.permission_key IS NOT NULL), ARRAY[]::text[]),
    dat.expires_at, s.expires_at
  )::app_private.desktop_access_principal_row
  FROM public.desktop_access_tokens dat
  JOIN public.sessions s ON s.id = dat.session_id
  JOIN public.users u ON u.id = s.user_id
  JOIN public.tenants t ON t.id = s.tenant_id
  JOIN public.memberships m ON m.id = s.membership_id
    AND m.tenant_id = s.tenant_id AND m.user_id = s.user_id
  LEFT JOIN public.membership_roles mr ON mr.tenant_id = m.tenant_id AND mr.membership_id = m.id
  LEFT JOIN public.roles r ON r.tenant_id = mr.tenant_id AND r.id = mr.role_id
  LEFT JOIN public.role_permissions rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
  WHERE dat.token_hash = p_token_hash
    AND dat.revoked_at IS NULL AND dat.expires_at > statement_timestamp()
    AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    AND s.idle_expires_at > statement_timestamp()
    AND u.status = 'ACTIVE' AND t.status = 'ACTIVE' AND m.status = 'ACTIVE'
  GROUP BY u.id, s.id, dat.id, t.id, m.id
$$;

REVOKE ALL ON FUNCTION app_private.resolve_password_login_identity(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.resolve_dev_login_identity(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.resolve_desktop_access_principal(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.resolve_password_login_identity(text) TO aivoya_app;
GRANT EXECUTE ON FUNCTION app_private.resolve_dev_login_identity(text) TO aivoya_app;
GRANT EXECUTE ON FUNCTION app_private.resolve_desktop_access_principal(bytea) TO aivoya_app;

RESET check_function_bodies;
RESET ROLE;
