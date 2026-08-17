import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  agentEvidenceRefSchema,
  computeAgentCanonicalFingerprint,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
  type AgentEvidenceRef,
  type AgentSkillInput,
} from '@aivoya/contracts'
import type {
  PortableExecutionContext,
  PortableReadPorts,
  PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import {
  PortableAgentModuleRegistry,
  PortableAgentRunner,
  runPortableAgentCli,
} from '@aivoya/agent-portable-runtime'

import {
  YIDA_PORTABLE_MODULE_VERSION,
  createYidaPortableModule,
} from './yida-portable-module.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const PROFILE_FINGERPRINT = 'a'.repeat(64)
const AS_OF = '2026-08-17T03:00:00.000Z'
const SHA = (character: string) => character.repeat(64)
const FIXTURES_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../test/fixtures/yida-portable')
const temporaryRoots: string[] = []

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function context(asOf = AS_OF): PortableExecutionContext {
  return {
    tenantId: TENANT_ID,
    actorId: ACTOR_ID,
    agentId: 'feishu',
    agentRunId: RUN_ID,
    skillRunId: SKILL_RUN_ID,
    productProfileVersion: 'profile/1',
    productProfileFingerprint: PROFILE_FINGERPRINT,
    idempotencyKey: 'yida-portable-test',
    asOf,
  }
}

function evidence(id = 'review-evidence-1'): AgentEvidenceRef {
  return agentEvidenceRefSchema.parse({
    id,
    tenantId: TENANT_ID,
    referenceKind: 'human_review',
    sourceType: 'human',
    sourceId: 'review-1',
    claim: 'Human approval and current preflight guard facts are bound to this synthetic action.',
    capturedAt: '2026-08-17T02:00:00.000Z',
    expiresAt: '2026-08-18T00:00:00.000Z',
    confidence: 1,
  })
}

function approvedAction() {
  return {
    content_version: '1.0.0',
    content_fingerprint: SHA('b'),
    audience_hash: SHA('c'),
    channel: 'email' as const,
    schedule_hash: SHA('d'),
    sender_account_id: 'sender-account-1',
    reply_to_hash: SHA('e'),
    attachment_set_hash: SHA('f'),
    rendering_fingerprint: SHA('1'),
    recipient_id: 'recipient-1',
    sequence_id: 'sequence-1',
    scheduled_at: AS_OF,
  }
}

function reviewToken(action = approvedAction()) {
  return {
    review_id: 'review-1',
    approved_by: 'human-reviewer-1',
    approved_at: '2026-08-17T02:00:00.000Z',
    expires_at: '2026-08-18T00:00:00.000Z',
    content_version: action.content_version,
    audience_hash: action.audience_hash,
    channel: action.channel,
    schedule_hash: action.schedule_hash,
    idempotency_key: computeAgentCanonicalFingerprint({ kind: 'yida-approved-action/v1', value: action }),
  }
}

function guards(execute = false) {
  const fact = { state: 'CURRENT_CLEAR' as const, evidence_id: 'review-evidence-1' }
  return {
    suppression: fact,
    reply_stop: fact,
    account_health: fact,
    channel_availability: fact,
    quota: fact,
    quiet_hours: fact,
    ...(execute ? { job_lease: fact } : {}),
  }
}

function scheduleInput(action = approvedAction(), actual = action): AgentSkillInput {
  const ref = evidence()
  return {
    context: context(),
    data: {
      job_id: 'requested-job-1',
      review_token: reviewToken(action),
      approved_action: action,
      actual_action: actual,
      guard_state: guards(),
    },
    evidenceRefs: [ref],
  }
}

function ports(refs: readonly AgentEvidenceRef[] = [evidence()]): PortableReadPorts {
  const byId = new Map(refs.map((ref) => [ref.id, ref]))
  return {
    async readEvidence(id) {
      const ref = byId.get(id)
      if (!ref) throw new Error(`missing evidence ${id}`)
      return structuredClone(ref)
    },
    async readArtifact() { throw new Error('artifact port must not be used') },
    async readSource() { throw new Error('source port must not be used') },
    async readProviderFixture() { throw new Error('provider fixture port must not be used') },
  }
}

async function schedule(): Promise<PreparedAgentExecution> {
  return createYidaPortableModule().prepare(
    context(),
    scheduleInput(),
    ports(),
    { agentId: 'feishu', skillId: 'feishu/schedule-approved-outreach' },
  )
}

async function executeInput(
  actual = approvedAction(),
  fakeOutcome: 'accepted' | 'failed' = 'accepted',
): Promise<AgentSkillInput> {
  const scheduled = await schedule()
  return {
    context: context(),
    data: {
      job_id: 'requested-job-1',
      review_token: reviewToken(),
      approved_action: approvedAction(),
      actual_action: actual,
      guard_state: guards(true),
      scheduled_job: scheduled.result.data.scheduledJob,
      fake_outcome: fakeOutcome,
    },
    evidenceRefs: [evidence()],
  }
}

describe('createYidaPortableModule', () => {
  it('declares the three frozen Feishu Skills under one fake-only module', () => {
    const module = createYidaPortableModule()
    expect(module.agentId).toBe('feishu')
    expect(module.moduleVersion).toBe(YIDA_PORTABLE_MODULE_VERSION)
    expect(module.skillIds).toEqual([
      'feishu/schedule-approved-outreach',
      'feishu/execute-channel-send',
      'feishu/monitor-channel-risk',
    ])
  })

  it('refuses execute-channel-send before reading ports when human approval is absent', async () => {
    const poison = new Proxy({}, {
      get() { throw new Error('no port may be read without approval') },
    }) as PortableReadPorts
    const result = await createYidaPortableModule().prepare(context(), {
      context: context(),
      data: { job_id: 'requested-job-1' },
      evidenceRefs: [],
    }, poison, { agentId: 'feishu', skillId: 'feishu/execute-channel-send' })
    expect(result.result).toMatchObject({
      status: 'stopped',
      skillId: 'feishu/execute-channel-send',
      data: { reasonCode: 'approval_missing', deliveryState: 'not_sent' },
    })
    expect(result.artifacts).toEqual([])
    expect(result.domainMutations).toEqual([])
  })

  it.each([
    ['content_fingerprint', SHA('9')],
    ['audience_hash', SHA('8')],
    ['schedule_hash', SHA('7')],
    ['channel', 'linkedin'],
    ['sender_account_id', 'sender-account-2'],
  ] as const)('refuses a changed approved binding: %s', async (field, value) => {
    const actual = { ...approvedAction(), [field]: value }
    const result = await createYidaPortableModule().prepare(
      context(),
      await executeInput(actual),
      ports(),
      { agentId: 'feishu', skillId: 'feishu/execute-channel-send' },
    )
    expect(result.result).toMatchObject({
      status: 'stopped',
      data: {
        reasonCode: 'approval_binding_mismatch',
        deliveryState: 'not_sent',
        mismatchedFields: [field],
      },
    })
    expect(result.artifacts).toEqual([])
    expect(result.domainMutations).toEqual([])
  })

  it('produces one deterministic schedule identity and lets the file store own replay', async () => {
    const first = await schedule()
    const second = await schedule()
    expect(second).toEqual(first)
    expect(first.domainMutations).toHaveLength(1)
    expect(first.domainMutations[0]?.identity).toMatch(new RegExp(`^${TENANT_ID}:[0-9a-f]{64}$`))
    expect(first.result.data).toMatchObject({ replayed: false })
  })

  it('returns a stable fake acceptance receipt without network access', async () => {
    const fetchSpy = vi.fn(async () => { throw new Error('network forbidden') })
    vi.stubGlobal('fetch', fetchSpy)
    const input = await executeInput()
    const result = await createYidaPortableModule().prepare(
      context(),
      input,
      ports(),
      { agentId: 'feishu', skillId: 'feishu/execute-channel-send' },
    )
    vi.unstubAllGlobals()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(result.result).toMatchObject({
      status: 'completed',
      data: {
        sendResult: {
          transportMode: 'fake',
          deliveryState: 'accepted',
          contentFingerprint: SHA('b'),
          recipientId: 'recipient-1',
          senderAccountId: 'sender-account-1',
          sentAt: AS_OF,
        },
      },
    })
    expect(result.domainMutations).toEqual([])
  })

  it('keeps transport failure distinct from pre-send refusal', async () => {
    const result = await createYidaPortableModule().prepare(
      context(),
      await executeInput(approvedAction(), 'failed'),
      ports(),
      { agentId: 'feishu', skillId: 'feishu/execute-channel-send' },
    )
    expect(result.result).toMatchObject({
      status: 'failed',
      data: {
        reasonCode: 'fake_transport_failed',
        deliveryState: 'failed',
        failureKind: 'transport_failed_after_attempt',
      },
    })
    expect(result.result.data.deliveryState).not.toBe('not_sent')
  })

  it('reports channel risk without mutating input or any domain state', async () => {
    const riskEvidence = agentEvidenceRefSchema.parse({
      id: 'risk-evidence-1',
      tenantId: TENANT_ID,
      referenceKind: 'canonical_external',
      sourceType: 'public_business',
      sourceId: 'risk-snapshot-1',
      claim: 'Synthetic current-clear channel risk snapshot.',
      capturedAt: '2026-08-17T02:00:00.000Z',
      confidence: 1,
    })
    const input: AgentSkillInput = {
      context: context(),
      data: {
        risk_input: {
          tenantId: TENANT_ID,
          asOf: AS_OF,
          previousState: 'CURRENT_CLEAR',
          scope: { accountScopeId: 'sender-account-1', recipientScopeId: 'recipient-1', sequenceScopeId: 'sequence-1' },
          suppressionState: 'CURRENT_CLEAR',
          replyStopState: 'CURRENT_CLEAR',
          accountHealthState: 'CURRENT_CLEAR',
          factEvidenceIds: {
            suppression: ['risk-evidence-1'],
            replyStop: ['risk-evidence-1'],
            accountHealth: ['risk-evidence-1'],
          },
          events: [],
          evidenceRefs: [riskEvidence],
        },
      },
      evidenceRefs: [riskEvidence],
    }
    const before = structuredClone(input)
    const result = await createYidaPortableModule().prepare(
      context(),
      input,
      ports([riskEvidence]),
      { agentId: 'feishu', skillId: 'feishu/monitor-channel-risk' },
    )
    expect(input).toEqual(before)
    expect(result.result).toMatchObject({
      status: 'completed',
      data: { stateMutationApplied: false, notAuthorization: true },
    })
    expect(result.domainMutations).toEqual([])
  })

  it('does not trust input shape to select the execute branch', async () => {
    const result = await createYidaPortableModule().prepare(
      context(),
      await executeInput(),
      ports(),
      { agentId: 'feishu', skillId: 'feishu/schedule-approved-outreach' },
    )
    expect(result.result).toMatchObject({
      skillId: 'feishu/schedule-approved-outreach',
      status: 'failed',
      data: { reasonCode: 'schedule_input_invalid' },
    })
  })

  it('contains no network client or credential-loading implementation', async () => {
    const source = await readFile(new URL('./yida-portable-module.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/\bfetch\s*\(/)
    expect(source).not.toMatch(/node:https|node:http|axios|undici/)
    expect(source).not.toMatch(/process\.env/)
  })
})

describe('Yida portable checked-in cases', () => {
  it.each([
    ['schedule-approved-outreach/completed', 'feishu/schedule-approved-outreach'],
    ['execute-channel-send/completed', 'feishu/execute-channel-send'],
    ['monitor-channel-risk/completed', 'feishu/monitor-channel-risk'],
  ] as const)('runs %s through the real file reader, registry, runner, and output store', async (caseName, skillId) => {
    const parent = await mkdtemp('/tmp/yida-portable-output-')
    temporaryRoots.push(parent)
    const run = await PortableAgentRunner.run({
      caseRoot: join(FIXTURES_ROOT, caseName),
      outputRoot: join(parent, 'output'),
      moduleRegistry: new PortableAgentModuleRegistry([createYidaPortableModule()]),
    })
    expect(run.status).toBe('completed')
    expect(run.skillId).toBe(skillId)
    if (skillId === 'feishu/monitor-channel-risk') expect(run.outputPaths.domain).toEqual([])
  })

  it.each([
    ['schedule-approved-outreach/completed', 'feishu/schedule-approved-outreach'],
    ['execute-channel-send/completed', 'feishu/execute-channel-send'],
    ['monitor-channel-risk/completed', 'feishu/monitor-channel-risk'],
  ] as const)('persists evidence integrity failure for %s instead of crashing', async (caseName, skillId) => {
    const parent = await mkdtemp('/tmp/yida-portable-evidence-integrity-')
    temporaryRoots.push(parent)
    const caseRoot = join(parent, 'case')
    const outputRoot = join(parent, 'output')
    await cp(join(FIXTURES_ROOT, caseName), caseRoot, { recursive: true })

    const inputPath = join(caseRoot, 'input.json')
    const input = JSON.parse(await readFile(inputPath, 'utf8')) as AgentSkillInput
    input.evidenceRefs[0] = {
      ...input.evidenceRefs[0]!,
      claim: 'Tampered evidence claim that differs from the declared evidence file.',
    }
    await writeFile(inputPath, `${JSON.stringify(input, null, 2)}\n`, 'utf8')

    const manifestPath = join(caseRoot, 'case.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      input: { fingerprint: string }
    }
    manifest.input.fingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(input))
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

    const stdout: string[] = []
    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'feishu',
    ], {
      stdout: (line) => stdout.push(line),
      stderr: () => undefined,
    }, {
      moduleRegistry: new PortableAgentModuleRegistry([createYidaPortableModule()]),
    })

    expect(exitCode).toBe(0)
    expect(JSON.parse(stdout.join('\n'))).toMatchObject({ status: 'ok', runStatus: 'failed', skillId })
    expect(JSON.parse(await readFile(join(outputRoot, 'result.json'), 'utf8'))).toMatchObject({
      status: 'failed',
      skillId,
      data: { reasonCode: 'evidence_integrity_failure' },
      error: { code: 'evidence_integrity_failure', retryable: false },
    })
  })

  it('commits one schedule effect and returns an exact replay on the second run', async () => {
    const parent = await mkdtemp('/tmp/yida-portable-replay-')
    temporaryRoots.push(parent)
    const outputRoot = join(parent, 'output')
    const request = {
      caseRoot: join(FIXTURES_ROOT, 'schedule-approved-outreach/completed'),
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([createYidaPortableModule()]),
    }
    const first = await PortableAgentRunner.run(request)
    const before = await readFile(join(outputRoot, 'run.json'), 'utf8')
    const second = await PortableAgentRunner.run(request)
    expect(first.outputPaths.domain).toHaveLength(1)
    expect(second).toEqual({ ...first, replayed: true })
    expect(await readFile(join(outputRoot, 'run.json'), 'utf8')).toBe(before)
  })
})
