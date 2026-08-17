import type {
  AgentMemoryEventAdapter,
  ExperienceCandidate,
  UnifiedSystemEvent,
} from './memory-profile.js'

export interface RunReflectionCandidateSource {
  loadReflectionCandidates(event: UnifiedSystemEvent): Promise<readonly ExperienceCandidate[]>
}

export class RunReflectionMemoryAdapter implements AgentMemoryEventAdapter {
  readonly adapterId = 'run-reflection'
  readonly adapterVersion = '1.0.0'
  readonly selector = Object.freeze({
    eventName: 'agent.reflection.completed', aggregateType: 'agent_reflection',
  })

  constructor(private readonly source: RunReflectionCandidateSource) {}

  loadCandidates(event: UnifiedSystemEvent): Promise<readonly ExperienceCandidate[]> {
    if (event.name !== this.selector.eventName || event.aggregateType !== this.selector.aggregateType
      || event.publicPayload.reflectionId !== event.aggregateId) {
      return Promise.resolve([])
    }
    return this.source.loadReflectionCandidates(event)
  }
}
