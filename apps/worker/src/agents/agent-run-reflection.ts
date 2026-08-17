import type { ExperienceCandidate } from './memory-profile.js'

type ReflectionInput = Readonly<{
  run: Readonly<{ id: string; status: string; businessOutcome: string | null }>
  summary: Readonly<{
    id: string
    kind: 'PHASE' | 'FINAL'
    majorEvent: boolean
    contentHash: string
    safeErrorCode?: string | null
  }>
  signals: Readonly<{
    humanCorrection?: boolean
    majorEventRef?: string
  }>
}>

export type ReflectionEligibility = Readonly<{
  eligible: boolean
  code: 'PHASE_NOT_MAJOR' | 'MAJOR_EVENT_PROVENANCE_REQUIRED' | 'MAJOR_PHASE_EVENT'
    | 'SIGNAL_PROVENANCE_REQUIRED'
    | 'IMPORTANT_FAILURE' | 'PARTIAL_OUTCOME' | 'HUMAN_CORRECTION' | 'ORDINARY_SUCCESS'
}>

export interface AgentReflectionGenerator {
  generate(input: ReflectionInput & Readonly<{ eligibilityCode: ReflectionEligibility['code'] }>):
    Promise<readonly ExperienceCandidate[]>
}

export function evaluateReflectionEligibility(input: ReflectionInput): ReflectionEligibility {
  if (input.summary.kind === 'PHASE') {
    if (!input.summary.majorEvent) return { eligible: false, code: 'PHASE_NOT_MAJOR' }
    if (!isStableSignalReference(input.signals.majorEventRef)) {
      return { eligible: false, code: 'MAJOR_EVENT_PROVENANCE_REQUIRED' }
    }
    return { eligible: true, code: 'MAJOR_PHASE_EVENT' }
  }
  if (hasExplicitSignal(input.signals) && !isStableSignalReference(input.signals.majorEventRef)) {
    return { eligible: false, code: 'SIGNAL_PROVENANCE_REQUIRED' }
  }
  if (input.signals.humanCorrection) return { eligible: true, code: 'HUMAN_CORRECTION' }
  if (input.run.status === 'FAILED' || input.run.status === 'BLOCKED'
    || input.run.businessOutcome === 'FAILURE') {
    return { eligible: true, code: 'IMPORTANT_FAILURE' }
  }
  if (input.run.businessOutcome === 'PARTIAL') return { eligible: true, code: 'PARTIAL_OUTCOME' }
  return { eligible: false, code: 'ORDINARY_SUCCESS' }
}

function isStableSignalReference(value: unknown): boolean {
  return typeof value === 'string'
    && /^system-event:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function hasExplicitSignal(signals: ReflectionInput['signals']): boolean {
  return signals.humanCorrection === true
}

export class AgentRunReflectionCoordinator {
  constructor(private readonly generator: AgentReflectionGenerator) {}

  async reflect(input: ReflectionInput): Promise<
    | Readonly<{ status: 'NOT_ELIGIBLE'; eligibilityCode: ReflectionEligibility['code'] }>
    | Readonly<{ status: 'COMPLETED'; eligibilityCode: ReflectionEligibility['code']; candidates: readonly ExperienceCandidate[] }>
  > {
    const eligibility = evaluateReflectionEligibility(input)
    if (!eligibility.eligible) {
      return { status: 'NOT_ELIGIBLE', eligibilityCode: eligibility.code }
    }
    const candidates = await this.generator.generate({ ...input, eligibilityCode: eligibility.code })
    return { status: 'COMPLETED', eligibilityCode: eligibility.code, candidates }
  }
}
