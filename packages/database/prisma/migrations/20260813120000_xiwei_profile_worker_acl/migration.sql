SET ROLE aivoya_owner;

-- Xiwei claimed-worker profile persistence: the accepted
-- ProductQualificationProfileStore append path runs on the aivoya_worker
-- connection inside the claimed-worker transaction. Grant only the minimum
-- writes that append path performs: head INSERT plus controlled head columns
-- for version advancement, and INSERT on the immutable history tables. The
-- updated_at column is included because Prisma's @updatedAt touch on the
-- logical head is part of that same accepted updateMany. No DELETE, no UPDATE
-- of history (append-only triggers stay in force), no broad table or schema
-- grant; PUBLIC remains revoked and ENABLE/FORCE RLS with the
-- tenant_isolation policies is unchanged. Worker SELECT on all four tables
-- was already granted by 20260807160000_product_qualification_profiles.

GRANT SELECT, INSERT ON product_qualification_profiles TO aivoya_worker;
GRANT UPDATE (current_version_number, updated_by_id, updated_at, version)
  ON product_qualification_profiles TO aivoya_worker;
GRANT INSERT ON product_qualification_profile_versions,
  product_qualification_profile_assertions,
  product_qualification_profile_assertion_evidence TO aivoya_worker;

RESET ROLE;
