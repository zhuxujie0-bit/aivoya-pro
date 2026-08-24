CREATE TABLE "QualificationFeedbackLineage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "artifactType" TEXT NOT NULL,
  "artifactId" TEXT NOT NULL,
  "artifactVersion" TEXT NOT NULL,
  "artifactFingerprint" TEXT NOT NULL,
  "parentArtifactType" TEXT,
  "parentArtifactId" TEXT,
  "parentArtifactVersion" TEXT,
  "parentArtifactFingerprint" TEXT,
  "metadata" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "QualificationFeedbackLineage_idempotency_key" ON "QualificationFeedbackLineage"("tenantId", "leadId", "artifactType", "artifactId", "artifactVersion", "artifactFingerprint");
CREATE UNIQUE INDEX "QualificationFeedbackLineage_immutable_version_key" ON "QualificationFeedbackLineage"("tenantId", "leadId", "artifactType", "artifactId", "artifactVersion");
CREATE INDEX "QualificationFeedbackLineage_tenant_lead_chronology_idx" ON "QualificationFeedbackLineage"("tenantId", "leadId", "createdAt", "id");
CREATE INDEX "QualificationFeedbackLineage_parent_identity_idx" ON "QualificationFeedbackLineage"("tenantId", "leadId", "parentArtifactType", "parentArtifactId", "parentArtifactVersion", "parentArtifactFingerprint");
CREATE OR REPLACE FUNCTION "QualificationFeedbackLineage_parent_complete_insert_fn"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF ((NEW."parentArtifactType" IS NULL)::integer
    + (NEW."parentArtifactId" IS NULL)::integer
    + (NEW."parentArtifactVersion" IS NULL)::integer
    + (NEW."parentArtifactFingerprint" IS NULL)::integer) NOT IN (0, 4) THEN
    RAISE EXCEPTION 'parent artifact identity must be complete or absent';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualificationFeedbackLineage_parent_complete_insert"
BEFORE INSERT ON "QualificationFeedbackLineage"
FOR EACH ROW EXECUTE FUNCTION "QualificationFeedbackLineage_parent_complete_insert_fn"();

CREATE OR REPLACE FUNCTION "QualificationFeedbackLineage_parent_exists_insert_fn"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."parentArtifactType" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "QualificationFeedbackLineage" AS parent
    WHERE parent."tenantId" = NEW."tenantId" AND parent."leadId" = NEW."leadId"
      AND parent."artifactType" = NEW."parentArtifactType" AND parent."artifactId" = NEW."parentArtifactId"
      AND parent."artifactVersion" = NEW."parentArtifactVersion" AND parent."artifactFingerprint" = NEW."parentArtifactFingerprint"
  ) THEN
    RAISE EXCEPTION 'parent artifact identity must resolve';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualificationFeedbackLineage_parent_exists_insert"
BEFORE INSERT ON "QualificationFeedbackLineage"
FOR EACH ROW EXECUTE FUNCTION "QualificationFeedbackLineage_parent_exists_insert_fn"();

CREATE OR REPLACE FUNCTION "QualificationFeedbackLineage_append_only_fn"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'qualification feedback lineage is append-only';
END;
$$;
CREATE TRIGGER "QualificationFeedbackLineage_append_only_update"
BEFORE UPDATE ON "QualificationFeedbackLineage"
FOR EACH ROW EXECUTE FUNCTION "QualificationFeedbackLineage_append_only_fn"();
CREATE TRIGGER "QualificationFeedbackLineage_append_only_delete"
BEFORE DELETE ON "QualificationFeedbackLineage"
FOR EACH ROW EXECUTE FUNCTION "QualificationFeedbackLineage_append_only_fn"();

CREATE TABLE "NormalizedOutcomeEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "contactId" TEXT,
  "campaignId" TEXT,
  "channel" TEXT NOT NULL,
  "outcomeType" TEXT NOT NULL CHECK ("outcomeType" IN ('DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'MEETING', 'QUOTE', 'WIN', 'REJECTION', 'BOUNCE', 'UNSUBSCRIBE', 'COMPLAINT', 'NO_RESPONSE', 'UNKNOWN')),
  "providerEventId" TEXT NOT NULL,
  "confidence" REAL NOT NULL CHECK ("confidence" >= 0.0 AND "confidence" <= 1.0),
  "observedAt" TIMESTAMP(3) NOT NULL,
  "rawEventPayload" JSONB NOT NULL,
  "evidenceRefs" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "NormalizedOutcomeEvent_tenant_provider_event_key" ON "NormalizedOutcomeEvent"("tenantId", "providerEventId");
CREATE INDEX "NormalizedOutcomeEvent_tenant_lead_chronology_idx" ON "NormalizedOutcomeEvent"("tenantId", "leadId", "observedAt", "id");
CREATE OR REPLACE FUNCTION "NormalizedOutcomeEvent_append_only_fn"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'normalized outcome events are append-only';
END;
$$;
CREATE TRIGGER "NormalizedOutcomeEvent_append_only_update"
BEFORE UPDATE ON "NormalizedOutcomeEvent"
FOR EACH ROW EXECUTE FUNCTION "NormalizedOutcomeEvent_append_only_fn"();
CREATE TRIGGER "NormalizedOutcomeEvent_append_only_delete"
BEFORE DELETE ON "NormalizedOutcomeEvent"
FOR EACH ROW EXECUTE FUNCTION "NormalizedOutcomeEvent_append_only_fn"();
