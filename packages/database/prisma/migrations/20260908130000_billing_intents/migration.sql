SET ROLE aivoya_owner;

CREATE TABLE public.billing_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  kind varchar(16) NOT NULL,
  pack_id varchar(64),
  target_plan_key varchar(32),
  quantity integer NOT NULL DEFAULT 1,
  note varchar(500),
  status varchar(16) NOT NULL DEFAULT 'pending',
  created_by_id uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  resolved_by_id uuid,
  resolved_at timestamptz(6)
);
CREATE INDEX billing_intents_tenant_id_status_idx ON public.billing_intents(tenant_id, status);

ALTER TABLE public.billing_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.billing_intents
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON public.billing_intents FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.billing_intents TO aivoya_app;

RESET ROLE;
