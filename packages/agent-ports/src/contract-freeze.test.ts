import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { computePortContractFingerprint, definePort } from './port-contract.js'
import { CONTRACTED_PORTS } from './ports/index.js'

const frozenUrl = new URL('./ports/port-contracts.frozen.json', import.meta.url)
const frozen = JSON.parse(readFileSync(fileURLToPath(frozenUrl), 'utf8')) as {
  schemaVersion: number
  ports: readonly {
    portId: string
    requestVersion: string
    responseVersion: string
    fieldTruthSource: string
    contractFingerprint: string
  }[]
}

describe('frozen field contracts', () => {
  it('has one frozen entry per contracted port, and no orphan entries', () => {
    const live = CONTRACTED_PORTS.map((port) => port.portId).sort()
    const recorded = frozen.ports.map((entry) => entry.portId).sort()
    expect(recorded).toEqual(live)
  })

  it('still hashes to the frozen fingerprint — a field change without a version bump fails here', () => {
    const drift: string[] = []
    for (const port of CONTRACTED_PORTS) {
      const entry = frozen.ports.find((candidate) => candidate.portId === port.portId)
      if (!entry) continue
      const actual = computePortContractFingerprint(port)
      if (actual !== entry.contractFingerprint) {
        drift.push(`${port.portId}: frozen ${entry.contractFingerprint} != actual ${actual}`)
      }
    }
    expect(drift).toEqual([])
  })

  it('keeps the declared versions in step with the frozen record', () => {
    for (const port of CONTRACTED_PORTS) {
      const entry = frozen.ports.find((candidate) => candidate.portId === port.portId)
      expect(entry).toBeDefined()
      expect(entry?.requestVersion).toBe(port.requestVersion)
      expect(entry?.responseVersion).toBe(port.responseVersion)
    }
  })

  it('records a field-truth source for every port, and never lets `inferred` stand alone', () => {
    const allowed = new Set(['recorded', 'official-doc', 'owner-existing', 'inferred'])
    for (const entry of frozen.ports) {
      expect(allowed.has(entry.fieldTruthSource)).toBe(true)
    }
    // `inferred` is the lowest tier in the goal's provenance ladder and may not be the sole basis
    // for a port passing its gate. Listing them here keeps the debt visible rather than silent.
    const inferred = frozen.ports.filter((entry) => entry.fieldTruthSource === 'inferred')
    expect(inferred.map((entry) => entry.portId)).toEqual([])
  })
})

describe('contract fingerprint', () => {
  const base = definePort({
    portId: 'lead.read',
    requestVersion: 'lead.read/request/1',
    responseVersion: 'lead.read/response/1',
    requestSchema: z.object({ leadId: z.string() }).strict(),
    responseSchema: z.object({ leadId: z.string(), stage: z.string() }).strict(),
    parseResponse: (raw) => raw as { leadId: string; stage: string },
  })

  it('is stable across identical definitions', () => {
    const twin = definePort({
      portId: 'lead.read',
      requestVersion: 'lead.read/request/1',
      responseVersion: 'lead.read/response/1',
      requestSchema: z.object({ leadId: z.string() }).strict(),
      responseSchema: z.object({ leadId: z.string(), stage: z.string() }).strict(),
      parseResponse: (raw) => raw as { leadId: string; stage: string },
    })
    expect(computePortContractFingerprint(twin)).toBe(computePortContractFingerprint(base))
  })

  it('changes when a request field is added', () => {
    const widened = definePort({
      ...base,
      requestSchema: z.object({ leadId: z.string(), asOf: z.string() }).strict(),
    })
    expect(computePortContractFingerprint(widened)).not.toBe(computePortContractFingerprint(base))
  })

  it('changes when a field becomes optional', () => {
    const loosened = definePort({
      ...base,
      responseSchema: z.object({ leadId: z.string(), stage: z.string().optional() }).strict(),
    })
    expect(computePortContractFingerprint(loosened)).not.toBe(computePortContractFingerprint(base))
  })

  it('changes when an enum gains a member', () => {
    const narrow = definePort({
      ...base,
      responseSchema: z.object({ leadId: z.string(), stage: z.enum(['new', 'won']) }).strict(),
    })
    const wide = definePort({
      ...base,
      responseSchema: z.object({ leadId: z.string(), stage: z.enum(['new', 'won', 'lost']) }).strict(),
    })
    expect(computePortContractFingerprint(wide)).not.toBe(computePortContractFingerprint(narrow))
  })
})
