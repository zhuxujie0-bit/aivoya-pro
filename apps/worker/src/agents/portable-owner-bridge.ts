import type { ControlledArtifactReference } from '@aivoya/database'

import type { AgentRunPipeline } from './agent-run-pipeline.js'

export type PortableTerminalStatus = 'completed' | 'needs_review' | 'stopped' | 'failed'
export type ProvenBusinessOutcome = 'SUCCESS' | 'PARTIAL' | 'FAILURE'

type RunHandle = Parameters<AgentRunPipeline['complete']>[0]
type OwnerTerminal = Parameters<AgentRunPipeline['complete']>[1]

export function mapPortableTerminal(
  status: PortableTerminalStatus,
  provenOutcome?: ProvenBusinessOutcome,
): Pick<OwnerTerminal, 'status' | 'outcome'> {
  const allowed: Readonly<Record<PortableTerminalStatus, readonly ProvenBusinessOutcome[]>> = {
    completed: ['SUCCESS', 'PARTIAL'],
    needs_review: ['PARTIAL'],
    stopped: [],
    failed: ['FAILURE'],
  }
  if (provenOutcome && !allowed[status].includes(provenOutcome)) {
    throw new TypeError('PORTABLE_OWNER_OUTCOME_PROOF_INVALID')
  }
  return {
    status: status === 'completed' ? 'SUCCEEDED'
      : status === 'needs_review' ? 'BLOCKED'
        : status === 'stopped' ? 'ABORTED' : 'FAILED',
    outcome: provenOutcome ?? 'UNKNOWN',
  }
}

export class PortableOwnerBridge {
  constructor(private readonly pipeline: Pick<AgentRunPipeline, 'complete' | 'resume'>) {}

  complete(run: RunHandle, input: Readonly<{
    status: PortableTerminalStatus
    reference: ControlledArtifactReference
    provenOutcome?: ProvenBusinessOutcome
    error?: Readonly<{ code: string, message: string }>
  }>) {
    const mapped = mapPortableTerminal(input.status, input.provenOutcome)
    return this.pipeline.complete(run, {
      ...mapped,
      outputRefs: [input.reference],
      ...(input.error ? { error: input.error } : {}),
      signals: {},
    })
  }

  resume(run: RunHandle, terminal: OwnerTerminal) {
    return this.pipeline.resume(run, terminal)
  }
}
