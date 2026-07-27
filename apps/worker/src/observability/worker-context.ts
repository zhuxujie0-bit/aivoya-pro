import { requestContextStore, type RequestContext } from '@aivoya/observability'

export interface WorkerContextInput extends Pick<RequestContext,
  'requestId' | 'tenantId' | 'actorId' | 'correlationId' | 'causationId' |
  'jobId' | 'jobType' | 'generation' | 'attempt'> {
  traceId?: string
}

export function withWorkerContext<T>(input: WorkerContextInput, callback: () => T): T {
  return requestContextStore.run({
    ...input,
    traceId: input.traceId ?? input.requestId,
    source: 'worker',
    membershipId: null,
    sessionId: null,
    permissions: [],
  }, callback)
}
