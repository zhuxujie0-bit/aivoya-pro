SET ROLE aivoya_owner;

CREATE TYPE "QualificationFactState" AS ENUM (
  'OBSERVED', 'INFERRED', 'UNKNOWN', 'CONTRADICTED', 'STALE', 'NOT_APPLICABLE'
);
CREATE TYPE "ProfileEvidenceReferenceKind" AS ENUM (
  'KNOWLEDGE_EVIDENCE', 'CANONICAL_EXTERNAL', 'LEGACY_SCOPED'
);
CREATE TYPE "ProfileEvidenceRole" AS ENUM (
  'SUPPORTING', 'CONTRADICTING', 'DERIVATION_INPUT'
);

CREATE TABLE product_qualification_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  current_version_number INTEGER NOT NULL DEFAULT 0,
  created_by_id UUID NOT NULL,
  updated_by_id UUID NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  version INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT product_qualification_profiles_current_version_valid CHECK (current_version_number >= 0),
  CONSTRAINT product_qualification_profiles_version_valid CHECK (version >= 1),
  CONSTRAINT product_qualification_profiles_tenant_id_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT product_qualification_profiles_tenant_id_product_id_fkey
    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT product_qualification_profiles_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT product_qualification_profiles_tenant_id_product_id_key UNIQUE (tenant_id, product_id)
);

CREATE TABLE product_qualification_profile_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  profile_id UUID NOT NULL,
  product_id UUID NOT NULL,
  version_number INTEGER NOT NULL,
  profile_version VARCHAR(128) NOT NULL,
  profile_fingerprint CHAR(64) NOT NULL,
  semantic_fingerprint CHAR(64) NOT NULL,
  schema_version VARCHAR(64) NOT NULL,
  effective_at TIMESTAMPTZ(6) NOT NULL,
  supersedes_profile_version_id UUID,
  canonical_metadata JSONB NOT NULL DEFAULT '{}',
  evidence_refs JSONB NOT NULL,
  unstructured_evidence_refs JSONB NOT NULL,
  created_by_id UUID NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT product_qualification_profile_versions_version_valid CHECK (version_number >= 1),
  CONSTRAINT product_qualification_profile_versions_fingerprints_valid CHECK (
    profile_fingerprint ~ '^[0-9a-f]{64}$' AND semantic_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT product_qualification_profile_versions_evidence_arrays CHECK (
    jsonb_typeof(evidence_refs) = 'array' AND jsonb_typeof(unstructured_evidence_refs) = 'array'
  ),
  CONSTRAINT pqp_versions_profile_fkey
    FOREIGN KEY (tenant_id, profile_id) REFERENCES product_qualification_profiles(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT pqp_versions_product_fkey
    FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT pqp_versions_supersedes_fkey
    FOREIGN KEY (tenant_id, supersedes_profile_version_id)
    REFERENCES product_qualification_profile_versions(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT product_qualification_profile_versions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT product_qualification_profile_versions_number_key UNIQUE (tenant_id, profile_id, version_number),
  CONSTRAINT product_qualification_profile_versions_name_key UNIQUE (tenant_id, profile_id, profile_version),
  CONSTRAINT product_qualification_profile_versions_semantic_key UNIQUE (tenant_id, profile_id, semantic_fingerprint)
);

CREATE INDEX product_qualification_profile_versions_effective_idx
  ON product_qualification_profile_versions(tenant_id, product_id, effective_at DESC, created_at DESC, version_number DESC);
CREATE INDEX product_qualification_profile_versions_supersedes_idx
  ON product_qualification_profile_versions(tenant_id, supersedes_profile_version_id);

CREATE TABLE product_qualification_profile_assertions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  profile_version_id UUID NOT NULL,
  criterion VARCHAR(128) NOT NULL,
  state "QualificationFactState" NOT NULL,
  value JSONB,
  confidence DOUBLE PRECISION,
  reason TEXT NOT NULL,
  suggested_evidence_type VARCHAR(128),
  derivation_rule_id VARCHAR(128),
  contradiction_reason TEXT,
  observed_at TIMESTAMPTZ(6),
  expires_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT product_qualification_profile_assertions_confidence_valid CHECK (
    confidence IS NULL OR (confidence >= 0 AND confidence <= 1)
  ),
  CONSTRAINT pqp_assertions_observed_value_required CHECK (
    state NOT IN ('OBSERVED', 'INFERRED') OR value IS NOT NULL
  ),
  CONSTRAINT product_qualification_profile_assertions_derivation_valid CHECK (
    (state = 'INFERRED' AND derivation_rule_id IS NOT NULL) OR
    (state <> 'INFERRED' AND derivation_rule_id IS NULL)
  ),
  CONSTRAINT product_qualification_profile_assertions_contradiction_valid CHECK (
    (state = 'CONTRADICTED' AND contradiction_reason IS NOT NULL) OR
    (state <> 'CONTRADICTED' AND contradiction_reason IS NULL)
  ),
  CONSTRAINT pqp_assertions_version_fkey
    FOREIGN KEY (tenant_id, profile_version_id)
    REFERENCES product_qualification_profile_versions(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT product_qualification_profile_assertions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT product_qualification_profile_assertions_criterion_key
    UNIQUE (tenant_id, profile_version_id, criterion)
);

CREATE INDEX product_qualification_profile_assertions_version_idx
  ON product_qualification_profile_assertions(tenant_id, profile_version_id);

CREATE TABLE product_qualification_profile_assertion_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  assertion_id UUID NOT NULL,
  evidence_ref VARCHAR(256) NOT NULL,
  reference_kind "ProfileEvidenceReferenceKind" NOT NULL,
  role "ProfileEvidenceRole" NOT NULL,
  knowledge_evidence_id UUID,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pqp_assertion_evidence_reference_valid CHECK (
    (reference_kind = 'KNOWLEDGE_EVIDENCE' AND knowledge_evidence_id IS NOT NULL)
    OR (reference_kind <> 'KNOWLEDGE_EVIDENCE' AND knowledge_evidence_id IS NULL)
  ),
  CONSTRAINT pqp_assertion_evidence_assertion_fkey
    FOREIGN KEY (tenant_id, assertion_id)
    REFERENCES product_qualification_profile_assertions(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT pqp_assertion_evidence_knowledge_fkey
    FOREIGN KEY (tenant_id, knowledge_evidence_id)
    REFERENCES knowledge_evidence(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT pqp_assertion_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT product_qualification_profile_assertion_evidence_link_key
    UNIQUE (tenant_id, assertion_id, evidence_ref, role)
);

CREATE INDEX product_qualification_profile_assertion_evidence_assertion_idx
  ON product_qualification_profile_assertion_evidence(tenant_id, assertion_id);
CREATE INDEX product_qualification_profile_assertion_evidence_knowledge_idx
  ON product_qualification_profile_assertion_evidence(tenant_id, knowledge_evidence_id);

CREATE TRIGGER product_qualification_profile_versions_append_only
BEFORE UPDATE OR DELETE ON product_qualification_profile_versions
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER product_qualification_profile_assertions_append_only
BEFORE UPDATE OR DELETE ON product_qualification_profile_assertions
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER product_qualification_profile_assertion_evidence_append_only
BEFORE UPDATE OR DELETE ON product_qualification_profile_assertion_evidence
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

ALTER TABLE product_qualification_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_qualification_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_qualification_profiles
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE product_qualification_profile_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_qualification_profile_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_qualification_profile_versions
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE product_qualification_profile_assertions ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_qualification_profile_assertions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_qualification_profile_assertions
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE product_qualification_profile_assertion_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_qualification_profile_assertion_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_qualification_profile_assertion_evidence
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON product_qualification_profiles,
  product_qualification_profile_versions,
  product_qualification_profile_assertions,
  product_qualification_profile_assertion_evidence
  FROM aivoya_app, aivoya_worker;

GRANT SELECT, INSERT, UPDATE ON product_qualification_profiles TO aivoya_app;
GRANT SELECT, INSERT ON product_qualification_profile_versions,
  product_qualification_profile_assertions,
  product_qualification_profile_assertion_evidence TO aivoya_app;

GRANT SELECT ON product_qualification_profiles,
  product_qualification_profile_versions,
  product_qualification_profile_assertions,
  product_qualification_profile_assertion_evidence TO aivoya_worker;

RESET ROLE;
