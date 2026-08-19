import { spawn } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  AGENT_IDS,
  agentSkillInputSchema,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
} from '@aivoya/contracts'

import type { PortableAgentModule, PreparedAgentExecution } from './contracts.js'
import { parsePortableCliArgs, runPortableAgentCli } from './cli.js'
import { PortableAgentModuleRegistry } from './module-registry.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const NOW = '2026-08-13T09:00:00.000Z'
const PROFILE_FINGERPRINT = 'a'.repeat(64)
const INPUT_FINGERPRINT = '4731fb9fd1d4ed3295d92fcee9c4e7019c07f53c213acb0c8a352730148ef1ee'
const EVIDENCE_FINGERPRINT = '8899a8aa3365280b05c7593a9ef3e6d9f646526a76717d61716a712e3777ad28'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function context() {
  return {
    tenantId: TENANT_ID,
    actorId: ACTOR_ID,
    agentId: 'xiwei' as const,
    agentRunId: RUN_ID,
    skillRunId: SKILL_RUN_ID,
    productProfileVersion: 'profile/1',
    productProfileFingerprint: PROFILE_FINGERPRINT,
    idempotencyKey: 'portable-case-1',
    asOf: NOW,
  }
}

function evidence() {
  return {
    id: 'evidence-1',
    tenantId: TENANT_ID,
    referenceKind: 'knowledge_evidence' as const,
    sourceType: 'tenant_document' as const,
    sourceId: 'source-1',
    claim: 'OEM service is supported.',
    capturedAt: NOW,
    confidence: 0.9,
  }
}

function input() {
  return {
    context: context(),
    data: { productId: 'product-1' },
    evidenceRefs: [evidence()],
  }
}

function prepared(): PreparedAgentExecution {
  return {
    tenantId: TENANT_ID,
    result: {
      status: 'completed',
      skillId: 'xiwei/build-product-profile',
      data: { artifactId: 'profile-artifact-1' },
      evidenceRefs: [evidence()],
      telemetry: {
        durationMs: 10,
        toolCalls: 0,
        modelVersion: 'deterministic',
        promptVersion: 'none',
      },
      nextHandoffs: [],
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [evidence()],
  }
}

function xiweiModule(prepare: PortableAgentModule['prepare'] = async () => prepared()): PortableAgentModule {
  return {
    agentId: 'xiwei',
    moduleVersion: 'xiwei-runtime/1',
    skillIds: ['xiwei/build-product-profile'],
    prepare,
  }
}

function registry(module: PortableAgentModule = xiweiModule()): PortableAgentModuleRegistry {
  return new PortableAgentModuleRegistry([module])
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function createCaseRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'aivoya-portable-cli-case-'))
  roots.push(root)
  await mkdir(join(root, 'evidence'), { recursive: true })
  const manifest = {
    schemaVersion: 'agent-portable-case/1',
    caseId: 'xiwei-build-completed',
    agentId: 'xiwei',
    skillId: 'xiwei/build-product-profile',
    moduleVersion: 'xiwei-runtime/1',
    contractVersion: 'agent-runtime/1',
    context: context(),
    input: { path: 'input.json', fingerprint: INPUT_FINGERPRINT },
    artifacts: [],
    evidence: [{
      id: 'evidence-1',
      tenantId: TENANT_ID,
      fingerprint: EVIDENCE_FINGERPRINT,
      path: 'evidence/evidence-1.json',
    }],
    sources: [],
    providerFixtures: [],
    output: { identity: 'xiwei-build-output-1', idempotencyFingerprint: 'b'.repeat(64) },
  }
  await Promise.all([
    writeJson(join(root, 'case.json'), manifest),
    writeJson(join(root, 'input.json'), input()),
    writeJson(join(root, 'evidence/evidence-1.json'), evidence()),
  ])
  return root
}

async function createOutputRoot(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'aivoya-portable-cli-output-'))
  roots.push(parent)
  return join(parent, 'output')
}

function captureIo() {
  const stdout: string[] = []
  const stderr: string[] = []
  return {
    io: {
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    },
    stdout: () => stdout.join('\n'),
    stderr: () => stderr.join('\n'),
  }
}

function inputFingerprint(value: unknown): string {
  return computeAgentInputFingerprint(toSafeAgentInputSnapshot(agentSkillInputSchema.parse(value)))
}

describe('portable CLI arguments', () => {
  it('accepts exactly the bounded case, output, and frozen module flags', () => {
    expect(parsePortableCliArgs(['--case', 'case-dir', '--out', 'out-dir', '--module', 'xiwei']))
      .toEqual({ caseRoot: 'case-dir', outputRoot: 'out-dir', agentId: 'xiwei' })
    expect(parsePortableCliArgs(['--module', 'fupan', '--out', 'out-dir', '--case', 'case-dir']))
      .toEqual({ caseRoot: 'case-dir', outputRoot: 'out-dir', agentId: 'fupan' })
    for (const agentId of AGENT_IDS) {
      expect(parsePortableCliArgs(['--case', 'case-dir', '--out', 'out-dir', '--module', agentId]).agentId)
        .toBe(agentId)
    }
  })

  it.each([
    { argv: [] as string[] },
    { argv: ['--case', 'case-dir'] },
    { argv: ['--case', 'case-dir', '--out', 'out-dir'] },
    { argv: ['--case', 'case-dir', '--out', 'out-dir', '--module'] },
    { argv: ['--case', '--out', 'out-dir', '--module', 'xiwei'] },
    { argv: ['--case', 'case-dir', '--case', 'other', '--out', 'out-dir', '--module', 'xiwei'] },
    { argv: ['--case', 'case-dir', '--out', 'out-dir', '--module', 'xiwei', '--unknown', 'x'] },
    { argv: ['--case', 'case-dir', '--out', 'out-dir', '--module', 'xiwei', 'extra'] },
    { argv: ['--case', 'case-dir', '--out', 'out-dir', '--module', 'nova'] },
    { argv: ['--case=case-dir', '--out', 'out-dir', '--module', 'xiwei'] },
  ])('rejects invalid argv %#', ({ argv }) => {
    expect(() => parsePortableCliArgs(argv)).toThrow(/argument|flag|module|missing|duplicate|unknown/i)
  })
})

describe('portable CLI execution', () => {
  it('keeps the default registry empty and reports module missing for xiwei', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const capture = captureIo()

    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], capture.io)

    expect(exitCode).toBeGreaterThan(0)
    expect(JSON.parse(capture.stdout())).toMatchObject({ status: 'error', code: 'module_missing' })
    expect(capture.stdout()).toBe(JSON.stringify(JSON.parse(capture.stdout())))
    expect(capture.stderr()).toMatch(/module missing/i)
    expect(capture.stderr()).not.toContain(caseRoot)
    expect(capture.stderr()).not.toContain(outputRoot)
  })

  it('rejects a CLI module selection that does not match the case Agent before prepare', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const capture = captureIo()
    const prepare = vi.fn(async () => prepared())

    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'fupan',
    ], capture.io, { moduleRegistry: registry(xiweiModule(prepare)) })

    expect(exitCode).toBeGreaterThan(0)
    expect(JSON.parse(capture.stdout())).toMatchObject({
      status: 'error',
      code: 'module_selection_mismatch',
    })
    expect(prepare).not.toHaveBeenCalled()
    await expect(access(outputRoot)).rejects.toThrow()
  })

  it('emits compact parseable JSON for a successful explicit harness run', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const capture = captureIo()

    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], capture.io, { moduleRegistry: registry() })

    expect(exitCode).toBe(0)
    expect(capture.stderr()).toBe('')
    const status = JSON.parse(capture.stdout()) as Record<string, unknown>
    expect(status).toMatchObject({
      status: 'ok',
      caseId: 'xiwei-build-completed',
      agentId: 'xiwei',
      skillId: 'xiwei/build-product-profile',
      runStatus: 'completed',
      replayed: false,
      outputIdentity: 'xiwei-build-output-1',
    })
    expect(status.inputFingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(status.semanticOutputFingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(capture.stdout()).toBe(JSON.stringify(status))
    expect(capture.stdout()).not.toContain(caseRoot)
    expect(capture.stdout()).not.toContain(outputRoot)
  })

  it('returns non-zero and preserves history for an output conflict', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const moduleRegistry = registry()
    const firstIo = captureIo()
    await expect(runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], firstIo.io, { moduleRegistry })).resolves.toBe(0)
    const before = await readFile(join(outputRoot, 'run.json'))

    const changedInput = { ...input(), data: { productId: 'product-2' } }
    const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as Record<string, unknown>
    manifest.input = {
      ...(manifest.input as Record<string, unknown>),
      fingerprint: inputFingerprint(changedInput),
    }
    await writeJson(join(caseRoot, 'case.json'), manifest)
    await writeJson(join(caseRoot, 'input.json'), changedInput)

    const secondIo = captureIo()
    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], secondIo.io, { moduleRegistry })

    expect(exitCode).toBeGreaterThan(0)
    expect(JSON.parse(secondIo.stdout())).toMatchObject({ status: 'error', code: 'output_conflict' })
    expect(secondIo.stderr()).not.toContain(caseRoot)
    expect(secondIo.stderr()).not.toContain(outputRoot)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(before)
  })

  it('sanitizes module execution diagnostics and emits an error status', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const capture = captureIo()
    const failing = xiweiModule(async () => {
      throw new Error(`authorization: Bearer raw-secret https://example.test/x?token=abc ${caseRoot}`)
    })

    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], capture.io, { moduleRegistry: registry(failing) })

    expect(exitCode).toBeGreaterThan(0)
    expect(JSON.parse(capture.stdout())).toMatchObject({ status: 'error', code: 'module_execution_failed' })
    expect(capture.stderr()).toMatch(/module execution failed/i)
    expect(capture.stderr()).not.toContain('raw-secret')
    expect(capture.stderr()).not.toContain('token=abc')
    expect(capture.stderr()).not.toContain(caseRoot)
  })

  it('does not accept module selection or executable paths from case data', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as Record<string, unknown>
    manifest.executablePath = '/bin/sh'
    await writeJson(join(caseRoot, 'case.json'), manifest)
    const prepare = vi.fn(async () => prepared())
    const capture = captureIo()

    const exitCode = await runPortableAgentCli([
      '--case', caseRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], capture.io, { moduleRegistry: registry(xiweiModule(prepare)) })

    expect(exitCode).toBeGreaterThan(0)
    expect(JSON.parse(capture.stdout())).toMatchObject({ status: 'error', code: 'invalid_case' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('reports an unavailable case root as invalid case without leaking the path', async () => {
    const missingRoot = join(await createOutputRoot(), 'missing-case')
    const outputRoot = await createOutputRoot()
    const capture = captureIo()

    const exitCode = await runPortableAgentCli([
      '--case', missingRoot,
      '--out', outputRoot,
      '--module', 'xiwei',
    ], capture.io, { moduleRegistry: registry() })

    expect(exitCode).toBeGreaterThan(0)
    expect(JSON.parse(capture.stdout())).toMatchObject({ status: 'error', code: 'invalid_case' })
    expect(capture.stderr()).not.toContain(missingRoot)
    expect(capture.stderr()).not.toContain(outputRoot)
  })
})

describe('portable CLI process streams', () => {
  it('exits 0 with empty stderr when the reader closes the pipe early (EPIPE)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aivoya-portable-cli-epipe-'))
    roots.push(root)
    const writerPath = join(root, 'writer.mjs')
    const stderrPath = join(root, 'writer-stderr.txt')
    const cliModuleUrl = pathToFileURL(
      fileURLToPath(new URL('../dist/cli.js', import.meta.url)),
    ).href
    await writeFile(writerPath, `
      import { ignorePipeClosureErrors } from ${JSON.stringify(cliModuleUrl)}
      ignorePipeClosureErrors(process.stdout)
      ignorePipeClosureErrors(process.stderr)
      for (let index = 0; index < 200000; index += 1) {
        process.stdout.write(\`portable-cli-line-\${index}\n\`)
      }
    `, 'utf8')

    // Same shape as the measured repro: the writer's stdout goes through a
    // real pipe into `head -2`, which exits after two lines and closes the
    // read end; PIPESTATUS surfaces the writer's exit code through bash.
    const childEnv = { ...process.env }
    delete childEnv.FORCE_COLOR
    delete childEnv.NO_COLOR
    const quotedNode = JSON.stringify(process.execPath)
    const quotedWriter = JSON.stringify(writerPath)
    const quotedStderr = JSON.stringify(stderrPath)
    const child = spawn('/bin/bash', [
      '-c',
      `${quotedNode} ${quotedWriter} 2>${quotedStderr} | head -2; exit "\${PIPESTATUS[0]}"`,
    ], { env: childEnv, stdio: ['ignore', 'ignore', 'ignore'] })

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on('close', (code) => resolve(code))
    })

    const stderr = await readFile(stderrPath, 'utf8')
    expect(exitCode, `child stderr: ${stderr}`).toBe(0)
    expect(stderr).toBe('')
  }, 30_000)
})
