import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  fromZhiyinValueHypothesisInputManifest,
  fromZhiyinValueHypothesisResultManifest,
  zhiyinValueHypothesisInputSchema,
  zhiyinValueHypothesisResultSchema,
} from './zhiyin-value-hypothesis.js'

function toSnakeCaseKey(key: string): string {
  if (/^[A-Z0-9_]+$/.test(key)) return key
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

function toSnakeCaseDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toSnakeCaseDeep)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [
    toSnakeCaseKey(key),
    toSnakeCaseDeep(nested),
  ]))
}

describe('Zhiyin value-hypothesis contracts', () => {
  it('accepts the persisted completed public fixture through the strict adapter', () => {
    const fixture = JSON.parse(readFileSync(
      new URL('../../agent-contracts/agents/zhiyin/skills/form-value-hypothesis/fixtures/success.json', import.meta.url),
      'utf8',
    ))
    const result = fromZhiyinValueHypothesisResultManifest(fixture)
    expect(result.status).toBe('completed')
    expect(result.nextHandoffs).toEqual([])
  })

  it('rejects any value result handoff or secondary terminal artifact', () => {
    const fixture = JSON.parse(readFileSync(
      new URL('../../agent-contracts/agents/zhiyin/skills/form-value-hypothesis/fixtures/success.json', import.meta.url),
      'utf8',
    ))
    const result = fromZhiyinValueHypothesisResultManifest(fixture)
    expect(() => zhiyinValueHypothesisResultSchema.parse({ ...result, nextHandoffs: ['zhibi/draft-outreach-message'] })).toThrow()
    expect(() => zhiyinValueHypothesisResultSchema.parse({
      ...result,
      status: 'stopped',
      data: { reasonCode: 'qualification_rejected', summary: 'Rejected.' },
      evidenceRefs: result.evidenceRefs,
    })).toThrow()
  })

  it('rejects equivalent non-UTC timestamps at the value input boundary', () => {
    const fixture = JSON.parse(readFileSync(
      new URL('../../buyer-qualification/test/fixtures/zhiyin-portable/value-priority/input.json', import.meta.url),
      'utf8',
    ))
    const manifest = toSnakeCaseDeep(fixture) as {
      context: { agent_run_id: string; workflow_run_id?: string }
    }
    manifest.context.workflow_run_id = manifest.context.agent_run_id
    delete manifest.context.agent_run_id
    const input = fromZhiyinValueHypothesisInputManifest(manifest)

    const valueEvidenceDrift = structuredClone(input)
    valueEvidenceDrift.data.opportunityValue.evidence[0]!.observedAt = '2026-08-09T20:00:00.000-04:00'
    expect(() => zhiyinValueHypothesisInputSchema.parse(valueEvidenceDrift)).toThrow()

    const contextAsOfDrift = structuredClone(input)
    contextAsOfDrift.context.asOf = '2026-08-13T20:00:00.000-04:00'
    expect(() => zhiyinValueHypothesisInputSchema.parse(contextAsOfDrift)).toThrow()
  })
})
