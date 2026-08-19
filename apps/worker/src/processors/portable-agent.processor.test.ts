import { describe, expect, it, vi } from 'vitest'

import { PortableAgentProcessor } from './portable-agent.processor.js'

describe('PortableAgentProcessor', () => {
  it('commits Portable core before resolving its persisted Artifact and completing Owner Pipeline', async () => {
    const order: string[] = []
    const core = { executeClaimed: vi.fn(async () => { order.push('core-commit'); return {
      replayed: false, workflowExecutionId: 'workflow-1', workflowRunAttemptId: 'attempt-1',
      status: 'completed' as const, primaryArtifactId: 'artifact-1', artifactIds: {},
    } }) }
    const resolver = { resolve: vi.fn(async () => { order.push('resolve'); return {
      kind: 'controlled-artifact' as const, id: 'artifact-1', contentHash: 'a'.repeat(64),
      capturedAt: '2026-08-14T07:00:00.000Z',
    } }) }
    const bridge = { complete: vi.fn(async () => { order.push('owner-complete') }) }
    const processor = new PortableAgentProcessor({ core: core as never, resolver, bridge: bridge as never })

    await processor.execute({} as never, { id: 'run-1' } as never)

    expect(order).toEqual(['core-commit', 'resolve', 'owner-complete'])
  })

  it('does not roll back or rerun terminal core data when Owner completion fails', async () => {
    const core = { executeClaimed: vi.fn(async () => ({ replayed: false,
      workflowExecutionId: 'workflow-1', workflowRunAttemptId: 'attempt-1', status: 'completed' as const,
      primaryArtifactId: 'artifact-1', artifactIds: {} })) }
    const resolver = { resolve: vi.fn(async () => ({ kind: 'controlled-artifact' as const,
      id: 'artifact-1', contentHash: 'a'.repeat(64), capturedAt: '2026-08-14T07:00:00.000Z' })) }
    const bridge = { complete: vi.fn(async () => { throw new Error('journal unavailable') }) }
    const processor = new PortableAgentProcessor({ core: core as never, resolver, bridge: bridge as never })

    await expect(processor.execute({} as never, { id: 'run-1' } as never))
      .rejects.toThrow('PORTABLE_OWNER_COMPLETION_PENDING')
    expect(core.executeClaimed).toHaveBeenCalledOnce()
  })

  it('routes resolver failure to the same recoverable pending state', async () => {
    const core = { executeClaimed: vi.fn(async () => ({ replayed: false,
      workflowExecutionId: 'workflow-1', workflowRunAttemptId: 'attempt-1', status: 'failed' as const,
      primaryArtifactId: 'artifact-1', artifactIds: {},
      safeError: { code: 'SAFE_FAILURE', message: 'Safe failure.' } })) }
    const resolver = { resolve: vi.fn(async () => { throw new Error('read unavailable') }) }
    const bridge = { complete: vi.fn() }
    const processor = new PortableAgentProcessor({ core: core as never, resolver, bridge: bridge as never })

    await expect(processor.execute({} as never, { id: 'run-1' } as never))
      .rejects.toThrow('PORTABLE_OWNER_COMPLETION_PENDING')
    expect(bridge.complete).not.toHaveBeenCalled()
  })

  it('passes the persisted safe failure into Owner completion', async () => {
    const core = { executeClaimed: vi.fn(async () => ({ replayed: false,
      workflowExecutionId: 'workflow-1', workflowRunAttemptId: 'attempt-1', status: 'failed' as const,
      primaryArtifactId: 'artifact-1', artifactIds: {},
      safeError: { code: 'SAFE_FAILURE', message: 'Safe failure.' } })) }
    const resolver = { resolve: vi.fn(async () => ({ kind: 'controlled-artifact' as const,
      id: 'artifact-1', contentHash: 'a'.repeat(64), capturedAt: '2026-08-14T07:00:00.000Z' })) }
    const bridge = { complete: vi.fn(async () => undefined) }
    const processor = new PortableAgentProcessor({ core: core as never, resolver, bridge: bridge as never })

    await processor.execute({} as never, { id: 'run-1' } as never)
    expect(bridge.complete).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      error: { code: 'SAFE_FAILURE', message: 'Safe failure.' },
    }))
  })
})
