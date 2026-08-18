import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'

import { getPostgres16Fixture } from '../testing/index.js'

const NOW = '2026-08-12T08:00:00.000Z'
const LATER = '2026-08-12T08:00:01.000Z'
const FINISHED = '2026-08-12T08:05:00.000Z'

type TerminalStatus = 'completed' | 'needs_review' | 'stopped' | 'failed'

interface Env { tenantId: string, actorId: string }
interface JobBinding { jobId: string, requestId: string }
interface PgError extends Error { code?: string, constraint?: string }

const hash64 = () => (randomUUID() + randomUUID()).replaceAll('-', '')

function receiptEnvelope(
  status: TerminalStatus,
  options: { skillId?: string, evidenceIds?: string[], withError?: boolean } = {},
) {
  const evidenceIds = options.evidenceIds ?? []
  return JSON.stringify({
    status,
    skillId: options.skillId ?? 'lieying/discover-buyers',
    data: { candidateCount: 1 },
    evidenceRefs: evidenceIds.map((id) => ({
      id,
      tenantId: 'ignored-by-db-closure',
      referenceKind: 'canonical_external',
      sourceType: 'trade',
      sourceId: 'importyeti:buyer-1',
      claim: 'Acme Importers imported industrial bearings in Q2.',
      capturedAt: NOW,
      confidence: 0.9,
    })),
    telemetry: { durationMs: 1, toolCalls: 0, modelVersion: 'deterministic/v1', promptVersion: 'deterministic/v1' },
    nextHandoffs: [],
    ...(status === 'failed' && (options.withError ?? true)
      ? { error: { code: 'PROVIDER_ERROR', message: 'Provider request failed.', retryable: false } }
      : {}),
  })
}

/**
 * Asserts the database error contract at the driver level: SQLSTATE plus the
 * stable lowercase snake_case constraint name from the error metadata, never
 * arbitrary message text.
 */
async function expectDbError(
  operation: Promise<unknown>,
  expected: { sqlstate: string, constraint?: string, message?: RegExp },
): Promise<void> {
  const error = await operation.then(
    () => { throw new Error(`expected SQLSTATE ${expected.sqlstate} but the statement succeeded`) },
    (thrown: unknown) => thrown,
  ) as PgError
  expect(error.code, error.message).toBe(expected.sqlstate)
  if (expected.constraint) expect(error.constraint, error.message).toBe(expected.constraint)
  if (expected.message) expect(error.message).toMatch(expected.message)
}

async function createJob(client: Client, env: Env): Promise<JobBinding> {
  const requestId = randomUUID()
  const result = await client.query<{ id: string }>(
    `INSERT INTO background_jobs (tenant_id, type, business_key, requested_by_id, request_id, input, updated_at)
     VALUES ($1, 'agent.run.v1', $2, $3, $4, '{}'::jsonb, $5::timestamptz)
     RETURNING id`,
    [env.tenantId, `agent-run:${randomUUID()}`, env.actorId, requestId, NOW],
  )
  return { jobId: result.rows[0]!.id, requestId }
}

async function insertRun(
  client: Client,
  env: Env,
  options: { status?: string, completedAt?: string | null, agentId?: string, job?: JobBinding } = {},
): Promise<string> {
  const job = options.job ?? await createJob(client, env)
  const agentId = options.agentId ?? 'lieying'
  const runId = randomUUID()
  await client.query(
    `INSERT INTO agent_runs (
       id, tenant_id, actor_id, agent_id, contract_version, schema_version,
       idempotency_scope, idempotency_key_hash, request_hash, input_fingerprint, safe_input_snapshot,
       product_profile_version, product_profile_fingerprint, status, as_of, request_id, background_job_id,
       received_at, completed_at
     ) VALUES (
       $1, $2, $3, $4, 'agent-runtime/1', 'agent-runtime-input/1',
       $5, $6, $7, $8, '{}'::jsonb,
       'profile/1', $9, $10, $11::timestamptz, $12, $13, $11::timestamptz, $14::timestamptz
     )`,
    [
      runId, env.tenantId, env.actorId, agentId,
      `agent-run:${agentId}:agent-runtime/1`, hash64(), hash64(), hash64(),
      hash64(), options.status ?? 'running', NOW, job.requestId, job.jobId, options.completedAt ?? null,
    ],
  )
  return runId
}

async function insertSkill(
  client: Client,
  env: Env,
  runId: string,
  options: {
    skillRunId?: string
    skillId?: string
    attempt?: number
    status?: string
    parentSkillRunId?: string | null
    completedAt?: string | null
  } = {},
): Promise<string> {
  const skillRunId = options.skillRunId ?? randomUUID()
  await client.query(
    `INSERT INTO agent_skill_runs (
       id, tenant_id, agent_run_id, parent_skill_run_id, skill_id, skill_version,
       input_fingerprint, safe_input_snapshot, attempt, status, next_handoffs, started_at, completed_at
     ) VALUES ($1, $2, $3, $4, $5, '1.0.0', $6, '{}'::jsonb, $7, $8, '[]'::jsonb, $9::timestamptz, $10::timestamptz)`,
    [
      skillRunId, env.tenantId, runId, options.parentSkillRunId ?? null,
      options.skillId ?? 'lieying/discover-buyers', hash64(),
      options.attempt ?? 1, options.status ?? 'running', NOW, options.completedAt ?? null,
    ],
  )
  return skillRunId
}

async function insertArtifact(
  client: Client,
  env: Env,
  runId: string,
  skillRunId: string | null,
  canonicalJson: string,
): Promise<string> {
  const artifactId = randomUUID()
  await client.query(
    `INSERT INTO agent_artifacts (
       id, tenant_id, agent_run_id, agent_skill_run_id, artifact_key, artifact_type, artifact_version,
       schema_version, content_fingerprint, status, canonical_json, created_at
     ) VALUES ($1, $2, $3, $4, $5, 'skill_result', '1.0.0', 'agent-artifact/1', $6, 'final', $7::jsonb, $8::timestamptz)`,
    [artifactId, env.tenantId, runId, skillRunId, `artifact-${randomUUID()}`, hash64(), canonicalJson, NOW],
  )
  return artifactId
}

async function insertEvidence(
  client: Client,
  env: Env,
  artifactId: string,
  evidenceId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO agent_artifact_evidence (
       id, tenant_id, artifact_id, evidence_id, reference_kind, source_type, source_id, claim,
       captured_at, confidence, critical
     ) VALUES ($1, $2, $3, $4, 'canonical_external', 'trade', 'importyeti:buyer-1',
       'Acme Importers imported industrial bearings in Q2.', $5::timestamptz, 0.9, false)`,
    [randomUUID(), env.tenantId, artifactId, evidenceId, NOW],
  )
}

async function finishSkill(
  client: Client,
  skillRunId: string,
  status: TerminalStatus,
  primaryArtifactId: string | null,
): Promise<void> {
  await client.query(
    `UPDATE agent_skill_runs
     SET status = $2, primary_artifact_id = $3, completed_at = $4::timestamptz
     WHERE id = $1`,
    [skillRunId, status, primaryArtifactId, LATER],
  )
}

async function finishRun(client: Client, runId: string, status: TerminalStatus): Promise<void> {
  await client.query(
    `UPDATE agent_runs SET status = $2, completed_at = $3::timestamptz WHERE id = $1`,
    [runId, status, FINISHED],
  )
}

/** Creates a run with one legitimately completed skill so the run is finishable. */
async function finishableRun(client: Client, env: Env): Promise<{ runId: string, skillRunId: string, artifactId: string }> {
  const runId = await insertRun(client, env)
  const skillRunId = await insertSkill(client, env, runId)
  const artifactId = await insertArtifact(client, env, runId, skillRunId, receiptEnvelope('completed', { evidenceIds: ['evidence-finishable-1'] }))
  await insertEvidence(client, env, artifactId, 'evidence-finishable-1')
  await finishSkill(client, skillRunId, 'completed', artifactId)
  return { runId, skillRunId, artifactId }
}

describe('agent runtime foundation migration (direct SQL)', () => {
  let admin: Client

  beforeAll(async () => {
    admin = new Client({ connectionString: getPostgres16Fixture().urls.admin })
    await admin.connect()
  })

  afterAll(async () => admin.end())

  async function setupEnv(suffix: string): Promise<Env> {
    const creator = await admin.query<{ id: string }>(
      `INSERT INTO users (email_normalized, display_name, updated_at)
       VALUES ($1, 'Migration creator', $2::timestamptz) RETURNING id`,
      [`migration-${randomUUID()}@aivoya.local`, NOW],
    )
    const tenant = await admin.query<{ id: string }>(
      `INSERT INTO tenants (slug, name, created_by_id, updated_at)
       VALUES ($1, $2, $3, $4::timestamptz) RETURNING id`,
      [`m-${suffix.slice(0, 16)}-${randomUUID().slice(0, 8)}`, `Migration ${suffix}`, creator.rows[0]!.id, NOW],
    )
    const actor = await admin.query<{ id: string }>(
      `INSERT INTO users (email_normalized, display_name, updated_at)
       VALUES ($1, 'Migration actor', $2::timestamptz) RETURNING id`,
      [`migration-${randomUUID()}@aivoya.local`, NOW],
    )
    await admin.query(
      `INSERT INTO memberships (tenant_id, user_id, status, updated_at)
       VALUES ($1, $2, 'ACTIVE', $3::timestamptz)`,
      [tenant.rows[0]!.id, actor.rows[0]!.id, NOW],
    )
    return { tenantId: tenant.rows[0]!.id, actorId: actor.rows[0]!.id }
  }

  it('inserts runs and skills only as running and keeps completed_at consistent with status', async () => {
    const env = await setupEnv('lifecycle')
    await expectDbError(insertRun(admin, env, { status: 'completed', completedAt: FINISHED }), {
      sqlstate: '23514', constraint: 'agent_runs_insert_running_only',
    })
    await expectDbError(insertRun(admin, env, { completedAt: FINISHED }), {
      sqlstate: '23514', constraint: 'agent_runs_completed_at_check',
    })

    const runId = await insertRun(admin, env)
    await expectDbError(insertSkill(admin, env, runId, { status: 'failed', completedAt: LATER }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_insert_running_only',
    })
    await expectDbError(insertSkill(admin, env, runId, { completedAt: LATER }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_completed_at_check',
    })

    await expectDbError(finishRun(admin, runId, 'completed'), {
      sqlstate: '23514', constraint: 'agent_runs_finish_requires_terminal_skills',
    })

    const skillRunId = await insertSkill(admin, env, runId)
    const artifactId = await insertArtifact(admin, env, runId, skillRunId, receiptEnvelope('completed', { evidenceIds: ['evidence-lifecycle-1'] }))
    await insertEvidence(admin, env, artifactId, 'evidence-lifecycle-1')
    await expectDbError(admin.query(
      `UPDATE agent_skill_runs SET status = 'completed', primary_artifact_id = $2 WHERE id = $1`,
      [skillRunId, artifactId],
    ), { sqlstate: '23514', constraint: 'agent_skill_runs_completed_at_check' })
  })

  it('binds a background job to at most one agent run', async () => {
    const env = await setupEnv('job-unique')
    const shared = await createJob(admin, env)
    await insertRun(admin, env, { job: shared })
    await expectDbError(insertRun(admin, env, { job: shared }), {
      sqlstate: '23505', constraint: 'agent_runs_background_job_unique',
    })
  })

  it('freezes run provenance fields while the run is running', async () => {
    const env = await setupEnv('provenance-freeze')
    const runId = await insertRun(admin, env)
    const tampers: Array<[string, string]> = [
      ['tenant_id', randomUUID()],
      ['actor_id', randomUUID()],
      ['request_id', 'tampered-request'],
      ['correlation_id', randomUUID()],
      ['background_job_id', randomUUID()],
    ]
    for (const [column, value] of tampers) {
      await expectDbError(admin.query(
        `UPDATE agent_runs SET ${column} = $2 WHERE id = $1`,
        [runId, value],
      ), { sqlstate: '23514', constraint: 'agent_runs_provenance_immutable' })
    }
  })

  it('makes terminal run and skill rows fully immutable, even under the same status', async () => {
    const env = await setupEnv('immutable')
    const { runId, skillRunId } = await finishableRun(admin, env)
    await finishRun(admin, runId, 'completed')

    await expectDbError(admin.query(`UPDATE agent_runs SET completed_at = $2::timestamptz WHERE id = $1`, [runId, LATER]), {
      sqlstate: '23514', constraint: 'agent_runs_terminal_immutable',
    })
    await expectDbError(admin.query(`UPDATE agent_runs SET safe_error = '{"code":"X"}'::jsonb WHERE id = $1`, [runId]), {
      sqlstate: '23514', constraint: 'agent_runs_terminal_immutable',
    })
    await expectDbError(admin.query(`UPDATE agent_runs SET status = 'completed' WHERE id = $1`, [runId]), {
      sqlstate: '23514', constraint: 'agent_runs_terminal_immutable',
    })
    await expectDbError(admin.query(`UPDATE agent_skill_runs SET safe_error = '{"code":"X"}'::jsonb WHERE id = $1`, [skillRunId]), {
      sqlstate: '23514', constraint: 'agent_skill_runs_terminal_immutable',
    })
    await expectDbError(admin.query(`UPDATE agent_skill_runs SET primary_artifact_id = $2 WHERE id = $1`, [skillRunId, randomUUID()]), {
      sqlstate: '23514', constraint: 'agent_skill_runs_terminal_immutable',
    })
    await expectDbError(admin.query(`UPDATE agent_skill_runs SET status = 'completed' WHERE id = $1`, [skillRunId]), {
      sqlstate: '23514', constraint: 'agent_skill_runs_terminal_immutable',
    })
  })

  it('rejects new skill runs once the run is terminal', async () => {
    const env = await setupEnv('terminal-run')
    const { runId } = await finishableRun(admin, env)
    await finishRun(admin, runId, 'completed')

    await expectDbError(insertSkill(admin, env, runId, { skillId: 'lieying/verify-company-identity' }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_run_already_terminal',
    })
  })

  it('scopes skill parents to the same tenant and run, rejects self, and freezes parent after insert', async () => {
    const env = await setupEnv('skill-parent')
    const outsider = await setupEnv('skill-parent-outsider')
    const runId = await insertRun(admin, env)
    const otherRunId = await insertRun(admin, env)
    const outsiderRunId = await insertRun(admin, outsider)
    const skillRunId = await insertSkill(admin, env, runId)
    const otherRunSkillId = await insertSkill(admin, env, otherRunId)
    const outsiderSkillId = await insertSkill(admin, outsider, outsiderRunId)

    await expectDbError(insertSkill(admin, env, runId, {
      skillId: 'lieying/verify-company-identity', parentSkillRunId: otherRunSkillId,
    }), { sqlstate: '23503', constraint: 'agent_skill_runs_parent_fkey' })

    const selfId = randomUUID()
    await expectDbError(insertSkill(admin, env, runId, {
      skillRunId: selfId, skillId: 'lieying/verify-company-identity', parentSkillRunId: selfId,
    }), { sqlstate: '23514', constraint: 'agent_skill_runs_no_self_parent_check' })

    await expectDbError(insertSkill(admin, env, runId, {
      skillId: 'lieying/verify-company-identity', parentSkillRunId: outsiderSkillId,
    }), { sqlstate: '23503', constraint: 'agent_skill_runs_parent_fkey' })

    const childId = await insertSkill(admin, env, runId, {
      skillId: 'lieying/verify-company-identity', parentSkillRunId: skillRunId,
    })
    const parentRow = await admin.query<{ parent_skill_run_id: string }>(
      `SELECT parent_skill_run_id FROM agent_skill_runs WHERE id = $1`, [childId],
    )
    expect(parentRow.rows).toEqual([{ parent_skill_run_id: skillRunId }])

    await expectDbError(admin.query(
      `UPDATE agent_skill_runs SET parent_skill_run_id = $2 WHERE id = $1`, [childId, otherRunSkillId],
    ), { sqlstate: '23514', constraint: 'agent_skill_runs_parent_immutable' })
    await expectDbError(admin.query(
      `UPDATE agent_skill_runs SET parent_skill_run_id = $2 WHERE id = $1`, [childId, childId],
    ), { sqlstate: '23514', constraint: 'agent_skill_runs_parent_immutable' })
    await expectDbError(admin.query(
      `UPDATE agent_skill_runs SET parent_skill_run_id = NULL WHERE id = $1`, [childId],
    ), { sqlstate: '23514', constraint: 'agent_skill_runs_parent_immutable' })
  })

  it('binds artifacts to a skill of the same tenant and the same run', async () => {
    const env = await setupEnv('artifact-binding')
    const outsider = await setupEnv('artifact-binding-outsider')
    const runId = await insertRun(admin, env)
    const otherRunId = await insertRun(admin, env)
    const outsiderRunId = await insertRun(admin, outsider)
    const skillRunId = await insertSkill(admin, env, runId)
    const outsiderSkillId = await insertSkill(admin, outsider, outsiderRunId)

    await expectDbError(insertArtifact(admin, env, otherRunId, skillRunId, receiptEnvelope('completed')), {
      sqlstate: '23503', constraint: 'agent_artifacts_skill_fkey',
    })
    await expectDbError(insertArtifact(admin, env, runId, outsiderSkillId, receiptEnvelope('completed')), {
      sqlstate: '23503', constraint: 'agent_artifacts_skill_fkey',
    })
  })

  it('requires a real, fully linked, unified result receipt for every terminal skill', async () => {
    const env = await setupEnv('receipt')

    const noPrimaryRun = await insertRun(admin, env)
    const noPrimarySkill = await insertSkill(admin, env, noPrimaryRun)
    await expectDbError(finishSkill(admin, noPrimarySkill, 'completed', null), {
      sqlstate: '23514', constraint: 'agent_skill_runs_terminal_requires_primary_receipt',
    })

    const unknownRun = await insertRun(admin, env)
    const unknownSkill = await insertSkill(admin, env, unknownRun)
    await expectDbError(finishSkill(admin, unknownSkill, 'completed', randomUUID()), {
      sqlstate: '23514', constraint: 'agent_skill_runs_primary_receipt_linkage',
    })

    const crossRunA = await insertRun(admin, env)
    const crossRunB = await insertRun(admin, env)
    const crossRunSkill = await insertSkill(admin, env, crossRunA)
    const foreignArtifact = await insertArtifact(admin, env, crossRunB, null, receiptEnvelope('completed'))
    await expectDbError(finishSkill(admin, crossRunSkill, 'completed', foreignArtifact), {
      sqlstate: '23514', constraint: 'agent_skill_runs_primary_receipt_linkage',
    })

    const crossSkillRun = await insertRun(admin, env)
    const crossSkillA = await insertSkill(admin, env, crossSkillRun)
    const crossSkillB = await insertSkill(admin, env, crossSkillRun, { skillId: 'lieying/verify-company-identity' })
    const otherSkillArtifact = await insertArtifact(admin, env, crossSkillRun, crossSkillB, receiptEnvelope('completed'))
    await expectDbError(finishSkill(admin, crossSkillA, 'completed', otherSkillArtifact), {
      sqlstate: '23514', constraint: 'agent_skill_runs_primary_receipt_linkage',
    })

    const mismatchRun = await insertRun(admin, env)
    const mismatchSkill = await insertSkill(admin, env, mismatchRun)
    const mismatchArtifact = await insertArtifact(admin, env, mismatchRun, mismatchSkill, receiptEnvelope('failed'))
    await expectDbError(finishSkill(admin, mismatchSkill, 'completed', mismatchArtifact), {
      sqlstate: '23514', constraint: 'agent_skill_runs_primary_receipt_incomplete',
    })

    const shallowRun = await insertRun(admin, env)
    const shallowSkill = await insertSkill(admin, env, shallowRun)
    const shallowArtifact = await insertArtifact(admin, env, shallowRun, shallowSkill, JSON.stringify({ status: 'completed' }))
    await expectDbError(finishSkill(admin, shallowSkill, 'completed', shallowArtifact), {
      sqlstate: '23514', constraint: 'agent_skill_runs_primary_receipt_incomplete',
    })
  })

  it('closes the receipt evidence set with the persisted evidence rows for completed and needs_review', async () => {
    const env = await setupEnv('receipt-closure')

    for (const status of ['completed', 'needs_review'] as const) {
      const emptyRefsRun = await insertRun(admin, env)
      const emptyRefsSkill = await insertSkill(admin, env, emptyRefsRun)
      const emptyRefsArtifact = await insertArtifact(admin, env, emptyRefsRun, emptyRefsSkill, receiptEnvelope(status))
      await expectDbError(finishSkill(admin, emptyRefsSkill, status, emptyRefsArtifact), {
        sqlstate: '23514', constraint: 'agent_skill_runs_terminal_requires_evidence',
      })

      const missingRun = await insertRun(admin, env)
      const missingSkill = await insertSkill(admin, env, missingRun)
      const missingArtifact = await insertArtifact(
        admin, env, missingRun, missingSkill, receiptEnvelope(status, { evidenceIds: ['evidence-missing-1'] }),
      )
      await expectDbError(finishSkill(admin, missingSkill, status, missingArtifact), {
        sqlstate: '23514', constraint: 'agent_skill_runs_receipt_evidence_mismatch',
      })

      const wrongRun = await insertRun(admin, env)
      const wrongSkill = await insertSkill(admin, env, wrongRun)
      const wrongArtifact = await insertArtifact(
        admin, env, wrongRun, wrongSkill, receiptEnvelope(status, { evidenceIds: ['evidence-wrong-1'] }),
      )
      await insertEvidence(admin, env, wrongArtifact, 'evidence-wrong-other')
      await expectDbError(finishSkill(admin, wrongSkill, status, wrongArtifact), {
        sqlstate: '23514', constraint: 'agent_skill_runs_receipt_evidence_mismatch',
      })

      const duplicateRun = await insertRun(admin, env)
      const duplicateSkill = await insertSkill(admin, env, duplicateRun)
      const duplicateArtifact = await insertArtifact(
        admin, env, duplicateRun, duplicateSkill,
        receiptEnvelope(status, { evidenceIds: ['evidence-dup-1', 'evidence-dup-1'] }),
      )
      await insertEvidence(admin, env, duplicateArtifact, 'evidence-dup-1')
      await expectDbError(finishSkill(admin, duplicateSkill, status, duplicateArtifact), {
        sqlstate: '23514', constraint: 'agent_skill_runs_receipt_duplicate_evidence',
      })

      const positiveRun = await insertRun(admin, env)
      const positiveSkill = await insertSkill(admin, env, positiveRun)
      const positiveArtifact = await insertArtifact(
        admin, env, positiveRun, positiveSkill,
        receiptEnvelope(status, { evidenceIds: [`evidence-${status}-a`, `evidence-${status}-b`] }),
      )
      await insertEvidence(admin, env, positiveArtifact, `evidence-${status}-a`)
      await insertEvidence(admin, env, positiveArtifact, `evidence-${status}-b`)
      await finishSkill(admin, positiveSkill, status, positiveArtifact)
      const done = await admin.query<{ status: string }>(
        `SELECT status FROM agent_skill_runs WHERE id = $1`, [positiveSkill],
      )
      expect(done.rows).toEqual([{ status }])
    }

    const extraRun = await insertRun(admin, env)
    const extraSkill = await insertSkill(admin, env, extraRun)
    const extraArtifact = await insertArtifact(admin, env, extraRun, extraSkill, receiptEnvelope('stopped'))
    await insertEvidence(admin, env, extraArtifact, 'evidence-extra-1')
    await expectDbError(finishSkill(admin, extraSkill, 'stopped', extraArtifact), {
      sqlstate: '23514', constraint: 'agent_skill_runs_receipt_evidence_mismatch',
    })
  })

  it('requires a sanitized error object inside failed receipts and keeps stopped/failed receipts complete', async () => {
    const env = await setupEnv('failed-receipt')

    const noErrorRun = await insertRun(admin, env)
    const noErrorSkill = await insertSkill(admin, env, noErrorRun)
    const noErrorArtifact = await insertArtifact(
      admin, env, noErrorRun, noErrorSkill, receiptEnvelope('failed', { withError: false }),
    )
    await expectDbError(finishSkill(admin, noErrorSkill, 'failed', noErrorArtifact), {
      sqlstate: '23514', constraint: 'agent_skill_runs_terminal_requires_safe_error',
    })

    for (const status of ['stopped', 'failed'] as const) {
      const runId = await insertRun(admin, env)
      const skillRunId = await insertSkill(admin, env, runId)
      const artifactId = await insertArtifact(admin, env, runId, skillRunId, receiptEnvelope(status))
      await finishSkill(admin, skillRunId, status, artifactId)
      const done = await admin.query<{ status: string }>(
        `SELECT status FROM agent_skill_runs WHERE id = $1`, [skillRunId],
      )
      expect(done.rows).toEqual([{ status }])
    }
  })

  it('aggregates the run from each skill latest attempt with failed > needs_review > stopped > completed', async () => {
    const env = await setupEnv('aggregation')

    const retriedRun = await insertRun(admin, env)
    const attempt1 = await insertSkill(admin, env, retriedRun)
    const failedArtifact = await insertArtifact(admin, env, retriedRun, attempt1, receiptEnvelope('failed'))
    await finishSkill(admin, attempt1, 'failed', failedArtifact)
    const attempt2 = await insertSkill(admin, env, retriedRun, { attempt: 2 })
    const retriedArtifact = await insertArtifact(
      admin, env, retriedRun, attempt2, receiptEnvelope('completed', { evidenceIds: ['evidence-retry-1'] }),
    )
    await insertEvidence(admin, env, retriedArtifact, 'evidence-retry-1')
    await finishSkill(admin, attempt2, 'completed', retriedArtifact)
    await finishRun(admin, retriedRun, 'completed')
    const retried = await admin.query<{ status: string }>(`SELECT status FROM agent_runs WHERE id = $1`, [retriedRun])
    expect(retried.rows).toEqual([{ status: 'completed' }])

    const failedRun = await insertRun(admin, env)
    const failedSkill = await insertSkill(admin, env, failedRun)
    const failedReceipt = await insertArtifact(admin, env, failedRun, failedSkill, receiptEnvelope('failed'))
    await finishSkill(admin, failedSkill, 'failed', failedReceipt)
    await expectDbError(finishRun(admin, failedRun, 'completed'), {
      sqlstate: '23514', constraint: 'agent_runs_finish_status_mismatch',
    })
    await finishRun(admin, failedRun, 'failed')

    const reviewRun = await insertRun(admin, env)
    const stoppedSkill = await insertSkill(admin, env, reviewRun)
    const stoppedReceipt = await insertArtifact(admin, env, reviewRun, stoppedSkill, receiptEnvelope('stopped'))
    await finishSkill(admin, stoppedSkill, 'stopped', stoppedReceipt)
    const reviewSkill = await insertSkill(admin, env, reviewRun, { skillId: 'lieying/verify-company-identity' })
    const reviewReceipt = await insertArtifact(
      admin, env, reviewRun, reviewSkill,
      receiptEnvelope('needs_review', { skillId: 'lieying/verify-company-identity', evidenceIds: ['evidence-review-1'] }),
    )
    await insertEvidence(admin, env, reviewReceipt, 'evidence-review-1')
    await finishSkill(admin, reviewSkill, 'needs_review', reviewReceipt)
    await expectDbError(finishRun(admin, reviewRun, 'stopped'), {
      sqlstate: '23514', constraint: 'agent_runs_finish_status_mismatch',
    })
    await finishRun(admin, reviewRun, 'needs_review')

    const emptyRun = await insertRun(admin, env)
    await expectDbError(finishRun(admin, emptyRun, 'completed'), {
      sqlstate: '23514', constraint: 'agent_runs_finish_requires_terminal_skills',
    })

    const runningRun = await insertRun(admin, env)
    await insertSkill(admin, env, runningRun)
    await expectDbError(finishRun(admin, runningRun, 'completed'), {
      sqlstate: '23514', constraint: 'agent_runs_finish_requires_terminal_skills',
    })
  })

  it('sequences attempts from 1 by strict max+1 and allows a single running attempt per run and skill', async () => {
    const env = await setupEnv('attempts')
    const runId = await insertRun(admin, env)

    await expectDbError(insertSkill(admin, env, runId, { attempt: 3 }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_attempt_sequence',
    })

    const attempt1 = await insertSkill(admin, env, runId)
    await expectDbError(insertSkill(admin, env, runId, { attempt: 2 }), {
      sqlstate: '23505', constraint: 'agent_skill_runs_one_running_attempt_key',
    })
    await expectDbError(insertSkill(admin, env, runId, { attempt: 1 }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_attempt_sequence',
    })

    const artifactId = await insertArtifact(admin, env, runId, attempt1, receiptEnvelope('failed'))
    await finishSkill(admin, attempt1, 'failed', artifactId)
    await expectDbError(insertSkill(admin, env, runId, { attempt: 3 }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_attempt_sequence',
    })
    await expectDbError(insertSkill(admin, env, runId, { attempt: 1 }), {
      sqlstate: '23514', constraint: 'agent_skill_runs_attempt_sequence',
    })
    await insertSkill(admin, env, runId, { attempt: 2 })

    const runningIndex = await admin.query<{ relname: string, indisunique: boolean, pred: string | null }>(
      `SELECT c.relname, i.indisunique, pg_get_expr(i.indpred, i.indrelid) AS pred
       FROM pg_index AS i
       JOIN pg_class AS c ON c.oid = i.indexrelid
       JOIN pg_namespace AS n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'agent_skill_runs_one_running_attempt_key'`,
    )
    expect(runningIndex.rows).toHaveLength(1)
    expect(runningIndex.rows[0]!.indisunique).toBe(true)
    expect(runningIndex.rows[0]!.pred).not.toBeNull()
    // Cast-insensitive semantic check: strip type casts and formatting so the
    // assertion does not depend on PostgreSQL's indexdef rendering.
    const normalizedPredicate = runningIndex.rows[0]!.pred!
      .replace(/::[a-zA-Z_ ]+(\(\d+\))?/g, '')
      .replace(/[\s()'"]/g, '')
      .toLowerCase()
    expect(normalizedPredicate).toBe('status=running')
  })

  it('keeps artifacts and evidence append-only under direct SQL', async () => {
    const env = await setupEnv('append-only')
    const runId = await insertRun(admin, env)
    const artifactId = await insertArtifact(admin, env, runId, null, JSON.stringify({ overall: 88 }))
    await insertEvidence(admin, env, artifactId, 'evidence-append-1')

    await expectDbError(admin.query(`UPDATE agent_artifacts SET status = 'archived' WHERE id = $1`, [artifactId]), {
      sqlstate: '23514', constraint: 'agent_artifacts_append_only',
    })
    await expectDbError(admin.query(`DELETE FROM agent_artifacts WHERE id = $1`, [artifactId]), {
      sqlstate: '23514', constraint: 'agent_artifacts_append_only',
    })
    await expectDbError(admin.query(`UPDATE agent_artifact_evidence SET claim = 'mutated' WHERE artifact_id = $1`, [artifactId]), {
      sqlstate: '23514', constraint: 'agent_artifact_evidence_append_only',
    })
    await expectDbError(admin.query(`DELETE FROM agent_artifact_evidence WHERE artifact_id = $1`, [artifactId]), {
      sqlstate: '23514', constraint: 'agent_artifact_evidence_append_only',
    })
  })

  it('proves the skill insert trigger takes a FOR UPDATE lock on the parent run row', async () => {
    const env = await setupEnv('trigger-lock')
    const { runId } = await finishableRun(admin, env)

    const sessionA = new Client({ connectionString: getPostgres16Fixture().urls.admin })
    const sessionB = new Client({ connectionString: getPostgres16Fixture().urls.admin })
    await Promise.all([sessionA.connect(), sessionB.connect()])
    try {
      await sessionA.query('BEGIN')
      const held = await sessionA.query(`SELECT id FROM agent_runs WHERE id = $1 FOR KEY SHARE`, [runId])
      expect(held.rows).toHaveLength(1)

      // The composite FK on agent_skill_runs only needs a FOR KEY SHARE lock on
      // the parent run row, which is compatible with the lock session A holds.
      // A block here can therefore only come from the insert trigger's own
      // SELECT ... FOR UPDATE on the parent run row.
      await sessionB.query('BEGIN')
      await sessionB.query(`SET LOCAL lock_timeout = '1s'`)
      await expectDbError(insertSkill(sessionB, env, runId, { skillId: 'lieying/verify-company-identity' }), {
        sqlstate: '55P03',
      })
      await sessionB.query('ROLLBACK')
      await sessionA.query('COMMIT')

      const skillRunId = await insertSkill(admin, env, runId, { skillId: 'lieying/verify-company-identity' })
      const inserted = await admin.query<{ status: string }>(
        `SELECT status FROM agent_skill_runs WHERE id = $1`, [skillRunId],
      )
      expect(inserted.rows).toEqual([{ status: 'running' }])
    } finally {
      await Promise.all([sessionA.end(), sessionB.end()])
    }
  }, 20_000)

  it('resolves job claims only for the worker role and only for a running job with an unfinished attempt', async () => {
    const env = await setupEnv('claim')
    const fixture = getPostgres16Fixture()
    const app = new Client({ connectionString: fixture.urls.app })
    const worker = new Client({ connectionString: fixture.urls.worker })
    await Promise.all([app.connect(), worker.connect()])

    const claimJob = async (target: JobBinding, generation: number, attemptNumber: number, finished = false) => {
      await admin.query(
        `UPDATE background_jobs SET status = 'RUNNING', generation = $2, attempt_count = $3, started_at = $4::timestamptz WHERE id = $1`,
        [target.jobId, generation, attemptNumber, NOW],
      )
      await admin.query(
        `INSERT INTO job_attempts (tenant_id, background_job_id, generation, attempt_number, worker_id, started_at, finished_at)
         VALUES ($1, $2, $3, $4, 'worker-migration-direct-sql', $5::timestamptz, $6::timestamptz)`,
        [env.tenantId, target.jobId, generation, attemptNumber, NOW, finished ? LATER : null],
      )
    }

    try {
      const binding = await createJob(admin, env)
      await claimJob(binding, 1, 1)

      const derived = await worker.query<{ tenant_id: string, actor_id: string, request_id: string, correlation_id: string | null }>(
        `SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 1)`, [binding.jobId],
      )
      expect(derived.rows).toEqual([{ tenant_id: env.tenantId, actor_id: env.actorId, request_id: binding.requestId, correlation_id: null }])

      await expectDbError(app.query(
        `SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 1)`, [binding.jobId],
      ), { sqlstate: '42501', message: /permission denied for function agent_job_execution_context/i })

      const wrongGeneration = await worker.query(`SELECT * FROM app_private.agent_job_execution_context($1::uuid, 2, 1)`, [binding.jobId])
      expect(wrongGeneration.rows).toEqual([])
      const wrongAttempt = await worker.query(`SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 2)`, [binding.jobId])
      expect(wrongAttempt.rows).toEqual([])
      const unknownJob = await worker.query(`SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 1)`, [randomUUID()])
      expect(unknownJob.rows).toEqual([])

      await expectDbError(app.query(
        `SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 1)`, [binding.jobId],
      ), { sqlstate: '42501', message: /permission denied for function agent_job_execution_context/i })

      const queuedBinding = await createJob(admin, env)
      await admin.query(`UPDATE background_jobs SET status = 'QUEUED' WHERE id = $1`, [queuedBinding.jobId])
      const queued = await worker.query(`SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 1)`, [queuedBinding.jobId])
      expect(queued.rows).toEqual([])

      const finishedBinding = await createJob(admin, env)
      await claimJob(finishedBinding, 1, 1, true)
      const finishedAttempt = await worker.query(`SELECT * FROM app_private.agent_job_execution_context($1::uuid, 1, 1)`, [finishedBinding.jobId])
      expect(finishedAttempt.rows).toEqual([])

      const privileges = await admin.query<{ app_exec: boolean, worker_exec: boolean }>(
        `SELECT
           has_function_privilege('aivoya_app', 'app_private.agent_job_execution_context(uuid,integer,integer)', 'EXECUTE') AS app_exec,
           has_function_privilege('aivoya_worker', 'app_private.agent_job_execution_context(uuid,integer,integer)', 'EXECUTE') AS worker_exec`,
      )
      expect(privileges.rows).toEqual([{ app_exec: false, worker_exec: true }])
    } finally {
      await Promise.all([app.end(), worker.end()])
    }
  })

  it('executes the app-to-worker lifecycle under the tenant GUC and fails closed without it', async () => {
    const env = await setupEnv('runtime-role-lifecycle')
    const job = await createJob(admin, env)
    const fixture = getPostgres16Fixture()
    const app = new Client({ connectionString: fixture.urls.app })
    const worker = new Client({ connectionString: fixture.urls.worker })
    await Promise.all([app.connect(), worker.connect()])

    try {
      await expectDbError(insertRun(app, env, { job }), {
        sqlstate: '42501', message: /row-level security/i,
      })

      let runId: string
      await app.query('BEGIN')
      try {
        await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [env.tenantId])
        runId = await insertRun(app, env, { job })
        await app.query('COMMIT')
      } catch (error) {
        await app.query('ROLLBACK')
        throw error
      }

      await expectDbError(insertSkill(worker, env, runId), {
        sqlstate: '23514', constraint: 'agent_skill_runs_run_already_terminal',
      })

      await worker.query('BEGIN')
      try {
        await worker.query(`SELECT set_config('app.tenant_id', $1, true)`, [env.tenantId])
        const skillRunId = await insertSkill(worker, env, runId)
        const evidenceId = 'evidence-runtime-role-lifecycle'
        const artifactId = await insertArtifact(
          worker,
          env,
          runId,
          skillRunId,
          receiptEnvelope('completed', { evidenceIds: [evidenceId] }),
        )
        await insertEvidence(worker, env, artifactId, evidenceId)
        await finishSkill(worker, skillRunId, 'completed', artifactId)
        await finishRun(worker, runId, 'completed')
        await worker.query('COMMIT')
      } catch (error) {
        await worker.query('ROLLBACK')
        throw error
      }

      const persisted = await admin.query<{ run_status: string, skill_status: string }>(
        `SELECT run.status AS run_status, skill.status AS skill_status
         FROM agent_runs AS run
         JOIN agent_skill_runs AS skill
           ON skill.tenant_id = run.tenant_id AND skill.agent_run_id = run.id
         WHERE run.id = $1`,
        [runId],
      )
      expect(persisted.rows).toEqual([{ run_status: 'completed', skill_status: 'completed' }])
    } finally {
      await Promise.all([app.end(), worker.end()])
    }
  })

  it('revokes PUBLIC and runtime-role execute on trigger and claim functions', async () => {
    const functions = [
      'agent_runs_enforce_provenance()',
      'agent_runs_enforce_insert()',
      'agent_runs_enforce_transition()',
      'agent_skill_runs_enforce_insert()',
      'agent_skill_runs_enforce_transition()',
      'reject_immutable_agent_artifact_change()',
      'agent_job_execution_context(uuid,integer,integer)',
    ]
    const publicGrants = await admin.query<{ proname: string }>(
      `SELECT p.proname
       FROM pg_proc AS p
       JOIN pg_namespace AS n ON n.oid = p.pronamespace,
       LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS acl
       WHERE n.nspname = 'app_private'
         AND p.proname IN (
           'agent_runs_enforce_provenance',
           'agent_runs_enforce_insert',
           'agent_runs_enforce_transition',
           'agent_skill_runs_enforce_insert',
           'agent_skill_runs_enforce_transition',
           'reject_immutable_agent_artifact_change',
           'agent_job_execution_context'
         )
         AND acl.grantee = 0`,
    )
    expect(publicGrants.rows).toEqual([])

    for (const signature of functions) {
      const grants = await admin.query<{ app_exec: boolean, worker_exec: boolean }>(
        `SELECT
           has_function_privilege('aivoya_app', $1, 'EXECUTE') AS app_exec,
           has_function_privilege('aivoya_worker', $1, 'EXECUTE') AS worker_exec`,
        [`app_private.${signature}`],
      )
      const isClaim = signature.startsWith('agent_job_execution_context')
      expect(grants.rows[0], signature).toEqual({ app_exec: false, worker_exec: isClaim })
    }

    const provenanceOwnerGrant = await admin.query<{ owner_exec: boolean }>(
      `SELECT has_function_privilege(
         'aivoya_owner',
         'app_private.agent_runs_enforce_provenance()',
         'EXECUTE'
       ) AS owner_exec`,
    )
    expect(provenanceOwnerGrant.rows).toEqual([{ owner_exec: false }])
  })

  it('runs lifecycle lookups as the tenant-scoped invoker and keeps trusted provenance as auth definer', async () => {
    const functions = await admin.query<{
      proname: string
      owner_name: string
      security_definer: boolean
    }>(
      `SELECT
         p.proname,
         pg_get_userbyid(p.proowner) AS owner_name,
         p.prosecdef AS security_definer
       FROM pg_proc AS p
       JOIN pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'app_private'
         AND p.proname IN (
           'agent_runs_enforce_insert',
           'agent_runs_enforce_transition',
           'agent_skill_runs_enforce_insert',
           'agent_skill_runs_enforce_transition',
           'agent_runs_enforce_provenance',
           'agent_job_execution_context'
         )
       ORDER BY p.proname`,
    )

    expect(functions.rows).toEqual([
      { proname: 'agent_job_execution_context', owner_name: 'aivoya_auth_definer', security_definer: true },
      { proname: 'agent_runs_enforce_insert', owner_name: 'aivoya_owner', security_definer: true },
      { proname: 'agent_runs_enforce_provenance', owner_name: 'aivoya_auth_definer', security_definer: true },
      { proname: 'agent_runs_enforce_transition', owner_name: 'aivoya_owner', security_definer: false },
      { proname: 'agent_skill_runs_enforce_insert', owner_name: 'aivoya_owner', security_definer: false },
      { proname: 'agent_skill_runs_enforce_transition', owner_name: 'aivoya_owner', security_definer: false },
    ])
  })
})
