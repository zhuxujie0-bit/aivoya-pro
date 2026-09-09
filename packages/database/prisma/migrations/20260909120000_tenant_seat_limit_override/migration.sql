-- Per-tenant seat limit override. When set, it supersedes the plan's default seat count
-- (PLANS[planKey].seats) so an operator can manually add seats without changing the plan.
-- NULL = fall back to the plan default. `tenants` already has RLS + column privileges, which
-- new columns inherit, so no policy/grant block is needed (mirrors 20260906011000).
ALTER TABLE "tenants"
  ADD COLUMN "seat_limit_override" INTEGER;
