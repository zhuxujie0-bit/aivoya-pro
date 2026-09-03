SET ROLE aivoya_owner;

ALTER TABLE "digital_human_recoveries"
  DROP CONSTRAINT "digital_human_recoveries_provider_check",
  ADD CONSTRAINT "digital_human_recoveries_provider_check" CHECK (
    "provider_id" = 'heygen'
    AND "provider_operation_id" <> ''
    AND "provider_operation_id" !~ '[^A-Za-z0-9_-]'
  );

RESET ROLE;
