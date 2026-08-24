SET ROLE aivoya_owner;
SET search_path TO public;

CREATE TYPE "PresetAccountRegistrationKind" AS ENUM ('SHARED_ADMIN', 'EXPERIENCE_PRESET');

CREATE UNIQUE INDEX "memberships_tenant_id_id_user_id_key"
  ON "memberships"("tenant_id", "id", "user_id");

CREATE TABLE "preset_account_registrations" (
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "PresetAccountRegistrationKind" NOT NULL,
    "provisioned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decommissioned_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "preset_account_registrations_pkey" PRIMARY KEY ("tenant_id", "membership_id"),
    CONSTRAINT "preset_account_registrations_tenant_id_fkey"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "preset_account_registrations_tenant_id_membership_id_user_id_fkey"
      FOREIGN KEY ("tenant_id", "membership_id", "user_id") REFERENCES "memberships"("tenant_id", "id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "preset_account_registrations_tenant_id_kind_decommissioned_at_idx"
  ON "preset_account_registrations"("tenant_id", "kind", "decommissioned_at");
CREATE UNIQUE INDEX "preset_account_registrations_one_active_shared_admin_idx"
  ON "preset_account_registrations"("tenant_id")
  WHERE "kind" = 'SHARED_ADMIN' AND "decommissioned_at" IS NULL;

CREATE POLICY "memberships_preset_owner_read" ON "memberships"
  FOR SELECT TO aivoya_owner USING (true);

ALTER TABLE "preset_account_registrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "preset_account_registrations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "preset_account_registrations_owner_read" ON "preset_account_registrations"
  FOR SELECT TO aivoya_owner USING (tenant_id = app_private.current_tenant_id());
CREATE POLICY "preset_account_registrations_owner_insert" ON "preset_account_registrations"
  FOR INSERT TO aivoya_owner
  WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY "preset_account_registrations_owner_update" ON "preset_account_registrations"
  FOR UPDATE TO aivoya_owner
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON "preset_account_registrations" FROM PUBLIC, aivoya_app, aivoya_worker, aivoya_auth_definer;

RESET search_path;
RESET ROLE;
