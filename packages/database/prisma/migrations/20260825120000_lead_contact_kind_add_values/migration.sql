-- Additive: extend the LeadContactKind enum to cover the desktop collector's
-- full contract (12 values). The Zod contract for lead contacts includes
-- TIKTOK, PINTEREST and XING, which the original enum
-- (20260812160000_desktop_lead_collector, 9 values) was missing. Existing
-- desktop rows use these kinds, so imports fail without them.
--
-- ALTER TYPE ... ADD VALUE cannot run inside a transaction block, so each
-- value is added as its own statement and guarded with IF NOT EXISTS to be
-- idempotent.
ALTER TYPE "LeadContactKind" ADD VALUE IF NOT EXISTS 'TIKTOK';
ALTER TYPE "LeadContactKind" ADD VALUE IF NOT EXISTS 'PINTEREST';
ALTER TYPE "LeadContactKind" ADD VALUE IF NOT EXISTS 'XING';
