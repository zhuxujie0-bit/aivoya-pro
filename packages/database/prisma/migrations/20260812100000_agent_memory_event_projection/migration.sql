SET ROLE aivoya_owner;

CREATE TYPE "AgentMemoryProjectionStatus" AS ENUM ('PROCESSING', 'COMPLETED', 'FAILED', 'IGNORED');

CREATE TABLE agent_memory_event_projections (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  source_event_id UUID NOT NULL,
  agent_id VARCHAR(120) NOT NULL,
  status "AgentMemoryProjectionStatus" NOT NULL DEFAULT 'PROCESSING',
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_owner VARCHAR(120),
  lease_until TIMESTAMPTZ(6),
  failure_code VARCHAR(100),
  ignored_reason VARCHAR(160),
  memory_record_id UUID,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ(6),
  CONSTRAINT agent_memory_event_projections_pkey PRIMARY KEY (id),
  CONSTRAINT agent_memory_event_projection_attempts_check CHECK (attempts >= 1),
  CONSTRAINT agent_memory_event_projection_terminal_check CHECK (
    (status = 'COMPLETED' AND memory_record_id IS NOT NULL AND completed_at IS NOT NULL)
    OR (status = 'IGNORED' AND ignored_reason IS NOT NULL AND completed_at IS NOT NULL)
    OR status IN ('PROCESSING', 'FAILED')
  )
);

CREATE UNIQUE INDEX agent_memory_event_projection_source_agent_key
  ON agent_memory_event_projections(tenant_id, source_event_id, agent_id);
CREATE INDEX agent_memory_event_projection_status_lease_idx
  ON agent_memory_event_projections(tenant_id, status, lease_until);

ALTER TABLE agent_memory_event_projections
  ADD CONSTRAINT agent_memory_event_projection_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE agent_memory_event_projections ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_memory_event_projections FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_memory_event_projection_isolation ON agent_memory_event_projections
  USING (
    tenant_id = app_private.current_tenant_id()
    AND agent_id = app_private.current_agent_id()
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND agent_id = app_private.current_agent_id()
  );

GRANT SELECT, INSERT, UPDATE ON agent_memory_event_projections TO aivoya_worker;

RESET ROLE;
