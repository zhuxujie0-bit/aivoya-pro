import { describe, expect, it, vi } from 'vitest'

import { formatModelEgressProbe, probeModelEgress } from './model-egress-probe.js'

const baseUrl = 'https://api.openai.com/v1'

describe('probeModelEgress', () => {
  it('reports the model endpoint as reachable', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"data":[]}', { status: 200 }))

    const result = await probeModelEgress({ baseUrl, apiKey: 'secret', fetchImpl: fetchImpl as unknown as typeof fetch })

    expect(result).toMatchObject({ status: 'reachable', baseUrl })
    expect(fetchImpl).toHaveBeenCalledWith('https://api.openai.com/v1/models', expect.objectContaining({ method: 'GET' }))
  })

  it.each([401, 403])('treats HTTP %i as reachable because the network answered', async (status) => {
    const result = await probeModelEgress({
      baseUrl, apiKey: 'wrong-key',
      fetchImpl: vi.fn(async () => new Response('', { status })) as unknown as typeof fetch,
    })

    // key 不对是配置问题，不是出网问题；报成出网不通只会把人引向错误的方向。
    expect(result.status).toBe('reachable')
  })

  it('reports a refused connection as unreachable without leaking the proxy credentials', async () => {
    const result = await probeModelEgress({
      baseUrl, apiKey: 'secret',
      fetchImpl: vi.fn(async () => {
        throw Object.assign(new Error('fetch failed'), {
          name: 'TypeError',
          cause: new Error('connect ECONNREFUSED http://user:pass@127.0.0.1:7892'),
        })
      }) as unknown as typeof fetch,
    })

    expect(result).toMatchObject({ status: 'unreachable', detail: 'TypeError: fetch failed' })
    expect(JSON.stringify(result)).not.toContain('user:pass')
  })

  it('skips silently when no model is configured', async () => {
    const fetchImpl = vi.fn()

    expect(await probeModelEgress({ fetchImpl: fetchImpl as unknown as typeof fetch }))
      .toEqual({ status: 'skipped', reason: 'not-configured' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives up rather than hanging the startup log', async () => {
    const result = await probeModelEgress({
      baseUrl, timeoutMs: 5,
      fetchImpl: ((_input: unknown, init: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })))
      })) as unknown as typeof fetch,
    })

    expect(result.status).toBe('unreachable')
  })
})

describe('formatModelEgressProbe', () => {
  it('states the consequence so the line is not read as a harmless warning', () => {
    const line = formatModelEgressProbe({
      status: 'unreachable', baseUrl, durationMs: 12, detail: 'TypeError: fetch failed',
    })

    const event = JSON.parse(line) as Record<string, unknown>
    expect(event).toMatchObject({ event: 'model_egress_probe', status: 'unreachable', baseUrl })
    expect(String(event.impact)).toContain('empty results')
    expect(line.endsWith('\n')).toBe(true)
  })
})
