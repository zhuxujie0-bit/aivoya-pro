import { createHash } from 'node:crypto'

export interface QualificationCoveragePolicy {
  version: string
  activation: 'INACTIVE_SHADOW_CONFIGURATION'
  minimumOverallCoverage: {
    QUALIFIED_COMPANY: number
    OUTREACH_READY: number
    PRIORITY: number
  }
}

export const QUALIFICATION_V22_COVERAGE_POLICY: QualificationCoveragePolicy = Object.freeze({
  version: 'qualification-coverage-policy/2.2.0',
  activation: 'INACTIVE_SHADOW_CONFIGURATION',
  minimumOverallCoverage: Object.freeze({
    QUALIFIED_COMPANY: 70,
    OUTREACH_READY: 80,
    PRIORITY: 90,
  }),
})

export function qualificationCoveragePolicyFingerprint(policy: QualificationCoveragePolicy): string {
  return createHash('sha256').update(JSON.stringify(canonicalValue(policy))).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
