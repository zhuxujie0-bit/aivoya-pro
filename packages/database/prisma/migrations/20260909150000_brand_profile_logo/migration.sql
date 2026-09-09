-- Add an optional logo URL to brand profile versions (nullable, additive — does not affect the
-- existing `voice`/signature column the outgoing-email signature feature reads).
SET ROLE aivoya_owner;

ALTER TABLE public.brand_profile_versions
  ADD COLUMN logo_url text;

RESET ROLE;
