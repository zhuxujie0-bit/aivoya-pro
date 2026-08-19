import { createHash } from 'node:crypto'
import { access, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

import {
  agentPortableCaseSchema,
  PortableAgentModuleRegistry,
  PortableAgentRunner,
  type PortableReadPorts,
} from '@aivoya/agent-portable-runtime'
import {
  agentEvidenceRefSchema,
  computeAgentCanonicalFingerprint,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
  type AgentEvidenceRef,
  type AgentSkillInput,
  type NormalizedOutcomeSource,
} from '@aivoya/contracts'

import {
  FUPAN_ATTRIBUTE_PORTABLE_SKILL_ID,
  FUPAN_CLASSIFY_PORTABLE_MODULE_VERSION,
  FUPAN_CLASSIFY_PORTABLE_SKILL_ID,
  FUPAN_RECALIBRATION_PORTABLE_SKILL_ID,
  createFupanPortableModule,
} from './fupan-portable-module.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const EVENT_ID = 'event-1'
const EVENT_FINGERPRINT = 'a'.repeat(64)
const NOW = '2026-08-13T10:00:00.000Z'
const PROFILE_FINGERPRINT = 'b'.repeat(64)

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function context() {
  return {
    tenantId: TENANT_ID,
    actorId: ACTOR_ID,
    agentId: 'fupan' as const,
    agentRunId: RUN_ID,
    skillRunId: SKILL_RUN_ID,
    productProfileVersion: 'profile/1',
    productProfileFingerprint: PROFILE_FINGERPRINT,
    idempotencyKey: 'fupan-portable-case-1',
    asOf: NOW,
  }
}

function source(changes: Record<string, unknown> = {}): NormalizedOutcomeSource {
  return {
    schemaVersion: 'normalized-outcome-source/v1',
    tenantId: TENANT_ID,
    sourceEventId: EVENT_ID,
    sourceEventFingerprint: EVENT_FINGERPRINT,
    leadId: null,
    contactId: null,
    campaignId: null,
    messageId: null,
    sequenceStepId: null,
    channel: 'email',
    sourceOutcomeType: 'DELIVERED',
    intentSignal: 'NOT_APPLICABLE',
    language: 'und',
    stopSequenceSignal: 'UNKNOWN',
    confidence: 0.8,
    observedAt: NOW,
    manualOverrideEvidenceId: null,
    evidenceIds: ['e-1', 'e-2'],
    ...changes,
  } as NormalizedOutcomeSource
}

function evidence(id: string, changes: Record<string, unknown> = {}): AgentEvidenceRef {
  return agentEvidenceRefSchema.parse({
    id,
    tenantId: TENANT_ID,
    referenceKind: 'interaction_event',
    sourceType: 'interaction_event',
    sourceId: EVENT_ID,
    claim: 'Normalized interaction event outcome.',
    capturedAt: NOW,
    confidence: 1,
    ...changes,
  })
}

function input(
  sourceData: Record<string, unknown> = source(),
  refs: readonly AgentEvidenceRef[] = [evidence('e-1'), evidence('e-2')],
): AgentSkillInput {
  return { context: context(), data: sourceData, evidenceRefs: [...refs] }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function createCaseRoot(
  sourceData: Record<string, unknown> = source(),
  refs: readonly AgentEvidenceRef[] = [evidence('e-1'), evidence('e-2')],
  caseId = 'fupan-classify-outcome-case',
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'aivoya-fupan-portable-case-'))
  roots.push(root)
  await mkdir(join(root, 'evidence'), { recursive: true })
  const parsedInput = input(sourceData, refs)
  const manifest = agentPortableCaseSchema.parse({
    schemaVersion: 'agent-portable-case/1',
    caseId,
    agentId: 'fupan',
    skillId: FUPAN_CLASSIFY_PORTABLE_SKILL_ID,
    moduleVersion: FUPAN_CLASSIFY_PORTABLE_MODULE_VERSION,
    contractVersion: 'agent-runtime/1',
    context: context(),
    input: {
      path: 'input.json',
      fingerprint: computeAgentInputFingerprint(toSafeAgentInputSnapshot(parsedInput)),
    },
    artifacts: [],
    evidence: refs.map((ref) => ({
      id: ref.id,
      tenantId: ref.tenantId,
      fingerprint: computeAgentCanonicalFingerprint(ref),
      path: `evidence/${ref.id}.json`,
    })),
    sources: [],
    providerFixtures: [],
    output: { identity: `${caseId}-output`, idempotencyFingerprint: 'c'.repeat(64) },
  })
  await writeJson(join(root, 'case.json'), manifest)
  await writeJson(join(root, 'input.json'), parsedInput)
  await Promise.all(refs.map((ref) => writeJson(join(root, `evidence/${ref.id}.json`), ref)))
  return root
}

async function createOutputRoot(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'aivoya-fupan-portable-output-'))
  roots.push(parent)
  return join(parent, 'output')
}

function registry() {
  return new PortableAgentModuleRegistry([createFupanPortableModule()])
}

describe('Fupan Portable classify-outcome module', () => {
  it('declares all three frozen Fupan Skills from one aligned module entry', () => {
    expect(createFupanPortableModule().skillIds).toEqual([
      FUPAN_CLASSIFY_PORTABLE_SKILL_ID,
      FUPAN_ATTRIBUTE_PORTABLE_SKILL_ID,
      FUPAN_RECALIBRATION_PORTABLE_SKILL_ID,
    ])
  })

  it.each([
    ['attribute-outcomes/completed', 'completed', 'outcomeAttribution'],
    ['propose-recalibration/insufficient-sample', 'completed', 'recalibrationProposal'],
  ] as const)('runs the checked-in portable case %s through the real registry and runner', async (fixture, status, dataKey) => {
    const caseRoot = fileURLToPath(new URL(`../test/fixtures/fupan-portable/${fixture}/`, import.meta.url))
    const outputRoot = await createOutputRoot()
    const run = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })
    expect(run.status).toBe(status)
    expect(run.outputPaths.artifacts).toHaveLength(1)
    expect(run.outputPaths.domain).toEqual([])
    const result = JSON.parse(await readFile(join(outputRoot, 'result.json'), 'utf8')) as Record<string, unknown>
    expect(result.data).toHaveProperty(dataKey)
    if (dataKey === 'recalibrationProposal') {
      expect((result.data as Record<string, Record<string, unknown>>).recalibrationProposal).toMatchObject({
        decision: 'DO_NOT_ADJUST',
        reasonCodes: ['INSUFFICIENT_SAMPLE'],
        proposedChange: null,
        activationAllowed: false,
      })
    }
  })

  it('executes all four terminal statuses through the real file reader, runner, output store, and explicit registry', async () => {
    const cases = [
      { label: 'completed', sourceData: source({ sourceOutcomeType: 'OPENED' }) },
      { label: 'needs_review', sourceData: source({ sourceOutcomeType: 'UNKNOWN', intentSignal: 'UNKNOWN' }) },
      { label: 'stopped', sourceData: source(), refs: [evidence('e-1')] },
      { label: 'failed', sourceData: source({ confidence: 'not-a-number' }) },
    ] as const
    for (const testCase of cases) {
      const caseRoot = await createCaseRoot(testCase.sourceData, testCase.refs, `fupan-${testCase.label}`)
      const outputRoot = await createOutputRoot()
      const run = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })
      expect(run.status, testCase.label).toBe(testCase.label)
      expect(run.replayed, testCase.label).toBe(false)
      const result = JSON.parse(await readFile(join(outputRoot, 'result.json'), 'utf8')) as Record<string, unknown>
      expect(result.status).toBe(testCase.label)
      if (testCase.label === 'completed' || testCase.label === 'needs_review') {
        expect(run.outputPaths.artifacts).toHaveLength(1)
        expect(run.outputPaths.evidence).toHaveLength(2)
        expect(result.data).toHaveProperty('classifiedOutcome')
      } else {
        expect(run.outputPaths.artifacts).toHaveLength(0)
        expect(run.outputPaths.evidence).toHaveLength(0)
        expect(result.data).toEqual({})
      }
      expect(run.outputPaths.domain).toHaveLength(0)
    }
  })

  it('replays exact output without rewriting it and conflicts when the input fingerprint changes', async () => {
    const caseRoot = await createCaseRoot(source({ sourceOutcomeType: 'OPENED' }))
    const outputRoot = await createOutputRoot()
    const first = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })
    const before = await readFile(join(outputRoot, 'run.json'), 'utf8')
    const beforeMtime = (await stat(join(outputRoot, 'run.json'))).mtimeMs
    const replay = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })
    expect(replay.replayed).toBe(true)
    expect(await readFile(join(outputRoot, 'run.json'), 'utf8')).toBe(before)
    expect((await stat(join(outputRoot, 'run.json'))).mtimeMs).toBe(beforeMtime)
    expect(replay.inputFingerprint).toBe(first.inputFingerprint)

    const changed = input(source({ sourceOutcomeType: 'BOUNCE', sourceEventFingerprint: 'd'.repeat(64) }))
    const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as Record<string, unknown>
    const inputEntry = manifest.input as Record<string, unknown>
    inputEntry.fingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(changed))
    await writeJson(join(caseRoot, 'case.json'), manifest)
    await writeJson(join(caseRoot, 'input.json'), changed)
    await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })).rejects.toThrow(/conflict/i)
  })

  it.each([
    ['source fingerprint', { sourceEventFingerprint: 'd'.repeat(64) }],
    ['outcome type', { sourceOutcomeType: 'BOUNCE' }],
    ['observed time', { observedAt: '2026-08-13T10:00:01.000Z' }],
    ['event lineage', { sourceEventId: 'event-2' }],
  ] as const)('rejects replay after a changed %s semantic input', async (_label, changes) => {
    const original = source()
    const caseRoot = await createCaseRoot(original)
    const outputRoot = await createOutputRoot()
    await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })
    const changed = source(changes)
    const changedEventId = 'sourceEventId' in changes ? changes.sourceEventId : undefined
    const changedRefs = [evidence('e-1', changedEventId ? { sourceId: changedEventId } : {}), evidence('e-2', changedEventId ? { sourceId: changedEventId } : {})]
    await writeJson(join(caseRoot, 'input.json'), input(changed, changedRefs))
    await Promise.all(changedRefs.map((ref) => writeJson(join(caseRoot, `evidence/${ref.id}.json`), ref)))
    const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as Record<string, unknown>
    const inputEntry = manifest.input as Record<string, unknown>
    inputEntry.fingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(input(changed, changedRefs)))
    const evidenceEntries = manifest.evidence as Array<Record<string, unknown>>
    for (const entry of evidenceEntries) {
      const ref = changedRefs.find(({ id }) => id === entry.id)
      if (ref) entry.fingerprint = computeAgentCanonicalFingerprint(ref)
    }
    await writeJson(join(caseRoot, 'case.json'), manifest)
    await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })).rejects.toThrow(/conflict/i)
  })

  it('keeps semantic output stable across object-key and evidence-set reorder in distinct output slots', async () => {
    const firstCase = await createCaseRoot(source({ sourceOutcomeType: 'OPENED', evidenceIds: ['e-1', 'e-2'] }), [evidence('e-1'), evidence('e-2')], 'fupan-order-first')
    const secondSource = Object.fromEntries(Object.entries(source({ sourceOutcomeType: 'OPENED', evidenceIds: ['e-2', 'e-1'] })).reverse())
    const secondCase = await createCaseRoot(secondSource, [evidence('e-2'), evidence('e-1')], 'fupan-order-second')
    const firstOutput = await createOutputRoot()
    const secondOutput = await createOutputRoot()
    const first = await PortableAgentRunner.run({ caseRoot: firstCase, outputRoot: firstOutput, moduleRegistry: registry() })
    const second = await PortableAgentRunner.run({ caseRoot: secondCase, outputRoot: secondOutput, moduleRegistry: registry() })
    expect(second.semanticOutputFingerprint).toBe(first.semanticOutputFingerprint)
    expect(second.inputFingerprint).not.toBe(first.inputFingerprint)
  })

  it('does not access provider, source, or artifact read ports', async () => {
    const module = createFupanPortableModule()
    const poison = new Proxy({}, {
      get() {
        throw new Error('poison read port accessed')
      },
    }) as PortableReadPorts
    const refs = [evidence('e-1'), evidence('e-2')]
    const prepared = await module.prepare(context(), input(source({ sourceOutcomeType: 'OPENED' }), refs), poison)
    expect(prepared.result.status).toBe('completed')
    expect(prepared.domainMutations).toEqual([])
  })

  it('rejects secret/raw payloads before any output is written', async () => {
    const caseRoot = await createCaseRoot(source())
    await writeJson(join(caseRoot, 'input.json'), {
      ...input(source()),
      data: { ...source(), providerPayload: { authorization: 'Bearer secret' } },
    })
    const outputRoot = await createOutputRoot()
    await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })).rejects.toThrow(/input|credential|provider/i)
    await expect(access(outputRoot)).rejects.toThrow()
  })

  it('uses a source-event-derived artifact identity and never emits mutation or handoff output', async () => {
    const caseRoot = await createCaseRoot(source({ sourceOutcomeType: 'OPENED' }))
    const outputRoot = await createOutputRoot()
    const run = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry() })
    const artifact = JSON.parse(await readFile(join(outputRoot, run.outputPaths.artifacts[0]!), 'utf8')) as Record<string, unknown>
    expect(artifact.artifactId).toBe(`fupan-classified-outcome:${EVENT_FINGERPRINT}`)
    expect(run.outputPaths.domain).toEqual([])
    const result = JSON.parse(await readFile(join(outputRoot, 'result.json'), 'utf8')) as Record<string, unknown>
    expect(result.nextHandoffs).toEqual([])
    expect(sha256(JSON.stringify(artifact.canonicalJson))).toMatch(/^[0-9a-f]{64}$/)
  })
})
