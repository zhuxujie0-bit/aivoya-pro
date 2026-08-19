import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

import {
  FileCaseReader,
  PortableAgentModuleRegistry,
  PortableAgentRunner,
} from '@aivoya/agent-portable-runtime'

import { createZhiyinPortableModule } from './zhiyin-portable-module.js'

const FIXTURE_ROOT = fileURLToPath(new URL('../test/fixtures/zhiyin-portable/', import.meta.url))
const outputRoots: string[] = []

afterEach(async () => {
  await Promise.all(outputRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('Zhiyin shared Portable File module', () => {
  it('replays the persisted 3 x 4 matrix with true score, qualify, and value outputs', async () => {
    const outputRoot = await mkdtemp(join(tmpdir(), 'zhiyin-portable-out-'))
    outputRoots.push(outputRoot)
    const registry = new PortableAgentModuleRegistry([createZhiyinPortableModule()])
    const expected = new Map([
      ['score-priority', ['completed', ['zhiyin/qualify-buyer']]],
      ['score-needs', ['needs_review', []]],
      ['score-rejected', ['completed', ['zhiyin/qualify-buyer']]],
      ['score-stopped', ['stopped', []]],
      ['qualify-priority', ['completed', ['zhiyin/form-value-hypothesis']]],
      ['qualify-needs', ['needs_review', []]],
      ['qualify-rejected', ['completed', []]],
      ['qualify-stopped', ['stopped', []]],
      ['value-priority', ['completed', []]],
      ['value-needs-review', ['needs_review', []]],
      ['value-rejected', ['stopped', []]],
      ['value-failed', ['failed', []]],
    ])

    for (const [caseName, [status, handoffs]] of expected) {
      const caseRoot = join(FIXTURE_ROOT, caseName)
      const snapshot = await FileCaseReader.open(caseRoot)
      const run = await PortableAgentRunner.run({
        caseRoot,
        outputRoot: join(outputRoot, caseName),
        moduleRegistry: registry,
      })
      expect(run.status, caseName).toBe(status)
      expect(run.skillId.startsWith('zhiyin/')).toBe(true)
      expect(run.outputPaths.domain, caseName).toHaveLength(0)
      const result = JSON.parse(await readFile(join(outputRoot, caseName, run.outputPaths.result), 'utf8')) as Record<string, unknown>
      expect(result.nextHandoffs, caseName).toEqual(handoffs)
      if (status === 'stopped' || status === 'failed') {
        expect(run.outputPaths.artifacts, caseName).toHaveLength(0)
        expect(result.evidenceRefs, caseName).toEqual([])
      } else {
        expect(run.outputPaths.artifacts, caseName).toHaveLength(1)
        expect(result.evidenceRefs, caseName).toHaveLength(snapshot.input.evidenceRefs.length)
      }
    }
  })
})
