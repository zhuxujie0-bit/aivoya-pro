SET ROLE aivoya_owner;

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  kind varchar(16) NOT NULL,
  plan_key varchar(32),
  cycle varchar(16),
  pack_id varchar(64),
  quantity integer NOT NULL DEFAULT 1,
  method varchar(16) NOT NULL,
  amount_rmb integer NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'pending',
  provider_ref varchar(128),
  qr_content varchar(2048),
  created_by_id uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp(),
  paid_at timestamptz(6)
);
CREATE INDEX payments_tenant_id_status_idx ON public.payments(tenant_id, status);
CREATE INDEX payments_provider_ref_idx ON public.payments(provider_ref);

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.payments
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON public.payments FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO aivoya_app;

RESET ROLE;
