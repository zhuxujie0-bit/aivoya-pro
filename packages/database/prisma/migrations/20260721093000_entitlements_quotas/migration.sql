SET ROLE aivoya_owner;
SET search_path TO public;

CREATE TYPE "EntitlementKind" AS ENUM ('FEATURE', 'QUOTA');
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'CANCELLED');
CREATE TYPE "UsageAction" AS ENUM ('RESERVE', 'COMMIT', 'RELEASE', 'ADJUST');

CREATE TABLE "entitlement_definitions" (
  "key" VARCHAR(96) NOT NULL,
  "kind" "EntitlementKind" NOT NULL,
  "description" VARCHAR(240) NOT NULL,
  "unit" VARCHAR(32),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "entitlement_definitions_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "plans" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "key" VARCHAR(64) NOT NULL,
  "version" INTEGER NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "plan_entitlements" (
  "plan_id" UUID NOT NULL,
  "plan_version" INTEGER NOT NULL,
  "entitlement_key" VARCHAR(96) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "limit_value" BIGINT,
  CONSTRAINT "plan_entitlements_pkey" PRIMARY KEY ("plan_id", "plan_version", "entitlement_key")
);

CREATE TABLE "tenant_subscriptions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "plan_version" INTEGER NOT NULL,
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tenant_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "quota_buckets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "subscription_id" UUID NOT NULL,
  "entitlement_key" VARCHAR(96) NOT NULL,
  "period_key" VARCHAR(64) NOT NULL,
  "limit_value" BIGINT NOT NULL,
  "used_value" BIGINT NOT NULL DEFAULT 0,
  "reserved_value" BIGINT NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "quota_buckets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "quota_buckets_nonnegative_and_within_limit" CHECK (
    "limit_value" >= 0 AND "used_value" >= 0 AND "reserved_value" >= 0
    AND "used_value" + "reserved_value" <= "limit_value"
  )
);

CREATE TABLE "usage_ledger" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "bucket_id" UUID NOT NULL,
  "action" "UsageAction" NOT NULL,
  "operation_key" VARCHAR(128) NOT NULL,
  "reserve_operation_key" VARCHAR(128),
  "amount" BIGINT NOT NULL,
  "balance_after_used" BIGINT NOT NULL,
  "balance_after_reserved" BIGINT NOT NULL,
  "actor_id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "reason" VARCHAR(240),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "usage_ledger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "usage_ledger_positive_settlement_amount" CHECK (
    "action" = 'ADJUST' OR "amount" > 0
  )
);

CREATE UNIQUE INDEX "plans_key_version_key" ON "plans"("key", "version");
CREATE UNIQUE INDEX "plans_id_version_key" ON "plans"("id", "version");
CREATE UNIQUE INDEX "tenant_subscriptions_tenant_id_id_key" ON "tenant_subscriptions"("tenant_id", "id");
CREATE INDEX "tenant_subscriptions_tenant_id_status_starts_at_ends_at_idx" ON "tenant_subscriptions"("tenant_id", "status", "starts_at", "ends_at");
CREATE UNIQUE INDEX "quota_buckets_tenant_id_id_key" ON "quota_buckets"("tenant_id", "id");
CREATE UNIQUE INDEX "quota_buckets_tenant_id_entitlement_key_period_key_key" ON "quota_buckets"("tenant_id", "entitlement_key", "period_key");
CREATE INDEX "quota_buckets_tenant_id_subscription_id_idx" ON "quota_buckets"("tenant_id", "subscription_id");
CREATE UNIQUE INDEX "usage_ledger_tenant_id_operation_key_key" ON "usage_ledger"("tenant_id", "operation_key");
CREATE INDEX "usage_ledger_tenant_id_bucket_id_created_at_idx" ON "usage_ledger"("tenant_id", "bucket_id", "created_at");
CREATE INDEX "usage_ledger_tenant_id_reserve_operation_key_idx" ON "usage_ledger"("tenant_id", "reserve_operation_key");

ALTER TABLE "plan_entitlements" ADD CONSTRAINT "plan_entitlements_plan_id_plan_version_fkey"
  FOREIGN KEY ("plan_id", "plan_version") REFERENCES "plans"("id", "version") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "plan_entitlements" ADD CONSTRAINT "plan_entitlements_entitlement_key_fkey"
  FOREIGN KEY ("entitlement_key") REFERENCES "entitlement_definitions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_plan_id_plan_version_fkey"
  FOREIGN KEY ("plan_id", "plan_version") REFERENCES "plans"("id", "version") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quota_buckets" ADD CONSTRAINT "quota_buckets_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quota_buckets" ADD CONSTRAINT "quota_buckets_tenant_id_subscription_id_fkey"
  FOREIGN KEY ("tenant_id", "subscription_id") REFERENCES "tenant_subscriptions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quota_buckets" ADD CONSTRAINT "quota_buckets_entitlement_key_fkey"
  FOREIGN KEY ("entitlement_key") REFERENCES "entitlement_definitions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "usage_ledger" ADD CONSTRAINT "usage_ledger_tenant_id_bucket_id_fkey"
  FOREIGN KEY ("tenant_id", "bucket_id") REFERENCES "quota_buckets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tenant_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_subscriptions_isolation ON "tenant_subscriptions"
  USING ("tenant_id" = app_private.current_tenant_id())
  WITH CHECK ("tenant_id" = app_private.current_tenant_id());
ALTER TABLE "quota_buckets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quota_buckets" FORCE ROW LEVEL SECURITY;
CREATE POLICY quota_buckets_isolation ON "quota_buckets"
  USING ("tenant_id" = app_private.current_tenant_id())
  WITH CHECK ("tenant_id" = app_private.current_tenant_id());
ALTER TABLE "usage_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usage_ledger" FORCE ROW LEVEL SECURITY;
CREATE POLICY usage_ledger_isolation ON "usage_ledger"
  USING ("tenant_id" = app_private.current_tenant_id())
  WITH CHECK ("tenant_id" = app_private.current_tenant_id());

CREATE OR REPLACE FUNCTION app_private.reject_published_plan_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'plans' THEN
    IF OLD.published_at IS NOT NULL THEN
      RAISE EXCEPTION 'published plans are immutable' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'plan_entitlements' THEN
    IF TG_OP = 'INSERT' AND EXISTS (
      SELECT 1 FROM public.plans p
      WHERE (p.id, p.version) = (NEW.plan_id, NEW.plan_version) AND p.published_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'published plan entitlements are immutable' USING ERRCODE = '55000';
    ELSIF TG_OP = 'DELETE' AND EXISTS (
      SELECT 1 FROM public.plans p
      WHERE (p.id, p.version) = (OLD.plan_id, OLD.plan_version) AND p.published_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'published plan entitlements are immutable' USING ERRCODE = '55000';
    ELSIF TG_OP = 'UPDATE' AND EXISTS (
      SELECT 1 FROM public.plans p
      WHERE (p.id, p.version) IN ((OLD.plan_id, OLD.plan_version), (NEW.plan_id, NEW.plan_version))
        AND p.published_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'published plan entitlements are immutable' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER plans_reject_published_mutation
  BEFORE UPDATE OR DELETE ON "plans"
  FOR EACH ROW EXECUTE FUNCTION app_private.reject_published_plan_mutation();
CREATE TRIGGER plan_entitlements_reject_published_mutation
  BEFORE INSERT OR UPDATE OR DELETE ON "plan_entitlements"
  FOR EACH ROW EXECUTE FUNCTION app_private.reject_published_plan_mutation();
REVOKE ALL ON FUNCTION app_private.reject_published_plan_mutation() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_private.reject_usage_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'usage ledger is immutable' USING ERRCODE = '55000';
END
$$;

CREATE TRIGGER usage_ledger_reject_mutation
  BEFORE UPDATE OR DELETE ON "usage_ledger"
  FOR EACH ROW EXECUTE FUNCTION app_private.reject_usage_ledger_mutation();
REVOKE ALL ON FUNCTION app_private.reject_usage_ledger_mutation() FROM PUBLIC;

REVOKE ALL ON "entitlement_definitions", "plans", "plan_entitlements", "tenant_subscriptions", "quota_buckets", "usage_ledger" FROM aivoya_app, aivoya_worker;
GRANT SELECT ON "entitlement_definitions", "plans", "plan_entitlements" TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON "tenant_subscriptions", "quota_buckets" TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON "usage_ledger" TO aivoya_app, aivoya_worker;

RESET search_path;
RESET ROLE;
