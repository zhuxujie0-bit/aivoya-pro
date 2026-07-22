SET ROLE aivoya_owner;

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "action" VARCHAR(96) NOT NULL,
    "resource_type" VARCHAR(96) NOT NULL,
    "resource_id" VARCHAR(160),
    "outcome" VARCHAR(16) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" VARCHAR(64) NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "actor_user_id" UUID,
    "tenant_hint" VARCHAR(160),
    "request_id" UUID NOT NULL,
    "ip_hash" BYTEA,
    "user_agent_hash" BYTEA,
    "details" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_events_tenant_id_occurred_at_idx" ON "audit_events"("tenant_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_events_tenant_id_resource_type_resource_id_idx" ON "audit_events"("tenant_id", "resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "security_events_occurred_at_idx" ON "security_events"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "security_events_actor_user_id_occurred_at_idx" ON "security_events"("actor_user_id", "occurred_at" DESC);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_events_isolation ON audit_events
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND actor_id = app_private.current_actor_id()
  );

CREATE OR REPLACE FUNCTION app_private.reject_immutable_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER audit_events_immutable
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_mutation();

-- Task9 may be applied after this independent migration.  Install its trigger
-- if the ledger already exists without making baseline/shadow replay depend on it.
DO $$
BEGIN
  IF to_regclass('public.usage_ledger') IS NOT NULL THEN
    CREATE TRIGGER usage_ledger_immutable
    BEFORE UPDATE OR DELETE ON usage_ledger
    FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_mutation();
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.record_security_event(
  p_type text,
  p_outcome text,
  p_actor_user_id uuid,
  p_tenant_hint text,
  p_request_id uuid,
  p_ip_hash bytea,
  p_user_agent_hash bytea,
  p_details jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE created_id uuid;
BEGIN
  IF p_type NOT IN ('LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'SESSION_REVOKED') THEN
    RAISE EXCEPTION 'invalid security event type' USING ERRCODE = '22023';
  END IF;
  IF p_outcome NOT IN ('SUCCESS', 'DENIED') THEN
    RAISE EXCEPTION 'invalid security event outcome' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.security_events (
    type, outcome, actor_user_id, tenant_hint, request_id,
    ip_hash, user_agent_hash, details
  ) VALUES (
    p_type, p_outcome, p_actor_user_id, left(p_tenant_hint, 160), p_request_id,
    p_ip_hash, p_user_agent_hash, COALESCE(p_details, '{}'::jsonb)
  ) RETURNING id INTO created_id;
  RETURN created_id;
END;
$$;

REVOKE ALL ON audit_events FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON audit_events TO aivoya_app, aivoya_worker;
REVOKE ALL ON security_events FROM PUBLIC, aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.record_security_event(text,text,uuid,text,uuid,bytea,bytea,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.record_security_event(text,text,uuid,text,uuid,bytea,bytea,jsonb)
  TO aivoya_app, aivoya_worker;

RESET ROLE;
