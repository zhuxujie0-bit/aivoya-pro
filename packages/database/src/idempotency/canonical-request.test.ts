import { describe, expect, it } from 'vitest'
import { canonicalRequestHash } from './canonical-request.js'

describe('canonicalRequestHash', () => {
  it('normalizes method, JSON object key order, and content type parameters', () => {
    const first = canonicalRequestHash({
      method: 'post',
      routeTemplate: '/api/v1/dev/test-jobs',
      contentType: 'Application/JSON; charset=utf-8',
      body: { outer: { beta: 2, alpha: 1 }, enabled: true },
    })
    const second = canonicalRequestHash({
      method: 'POST',
      routeTemplate: '/api/v1/dev/test-jobs',
      contentType: 'application/json',
      body: { enabled: true, outer: { alpha: 1, beta: 2 } },
    })

    expect(first).toMatch(/^[a-f0-9]{64}$/)
    expect(first).toBe(second)
  })

  it('keeps array order and route template in the command identity', () => {
    const hash = (routeTemplate: string, body: unknown) => canonicalRequestHash({
      method: 'POST',
      routeTemplate,
      contentType: 'application/json',
      body,
    })

    expect(hash('/api/v1/jobs', [1, 2])).not.toBe(hash('/api/v1/jobs', [2, 1]))
    expect(hash('/api/v1/jobs', [1, 2])).not.toBe(hash('/api/v1/other', [1, 2]))
  })
})
