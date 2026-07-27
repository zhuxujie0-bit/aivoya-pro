import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { requestContextStore, type RequestContext } from './request-context.js'

const context = (requestId: string): RequestContext => ({
  requestId,
  traceId: requestId,
  source: 'api',
  actorId: null,
  tenantId: null,
  membershipId: null,
  sessionId: null,
  permissions: [],
})

describe('requestContextStore', () => {
  it('isolates concurrent async request contexts and applies trusted patches', async () => {
    const firstId = randomUUID()
    const secondId = randomUUID()

    const [first, second] = await Promise.all([
      requestContextStore.run(context(firstId), async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        requestContextStore.assign({ tenantId: randomUUID() })
        return requestContextStore.require()
      }),
      requestContextStore.run(context(secondId), async () => requestContextStore.require()),
    ])

    expect(first.requestId).toBe(firstId)
    expect(first.tenantId).not.toBeNull()
    expect(second).toEqual(context(secondId))
    expect(requestContextStore.get()).toBeUndefined()
  })

  it('throws outside a context', () => {
    expect(() => requestContextStore.require()).toThrow('REQUEST_CONTEXT_MISSING')
  })

  it('replaces a frozen context when assigning a trusted patch', () => {
    const actorId = randomUUID()
    const { current, next } = requestContextStore.run(context(randomUUID()), () => {
      const current = requestContextStore.require()
      const next = requestContextStore.assign({ actorId })
      return { current, next }
    })

    expect(Object.isFrozen(current)).toBe(true)
    expect(Object.isFrozen(next)).toBe(true)
    expect(next).not.toBe(current)
    expect(current.actorId).toBeNull()
    expect(next.actorId).toBe(actorId)
  })
})
