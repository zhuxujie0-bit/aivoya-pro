import { describe, expect, it, vi } from 'vitest'
import { verifyEmails } from './email-verify.js'

function jsonResponse(body: unknown): Response {
  return { ok: true, json: async () => body } as unknown as Response
}

describe('verifyEmails', () => {
  const noSleep = async () => {}

  it('提交批量、轮询到 done 后映射 final_status', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ job_id: 'job-1', total: 3 }))
      .mockResolvedValueOnce(jsonResponse({ status: 'running', results: [] }))
      .mockResolvedValueOnce(jsonResponse({
        status: 'done',
        results: [
          { email: 'a@acme.com', final_status: 'DELIVERABLE' },
          { email: 'b@acme.com', final_status: 'CATCH_ALL' },
          { input: 'c@acme.com', final_status: 'UNDELIVERABLE' },
        ],
      }))
    const result = await verifyEmails(['a@acme.com', 'b@acme.com', 'c@acme.com'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep })
    expect(result.get('a@acme.com')).toBe('valid')
    expect(result.get('b@acme.com')).toBe('catch_all')
    expect(result.get('c@acme.com')).toBe('invalid')
    // 提交用 POST /api/batch
    expect((fetchImpl.mock.calls[0]?.[0] as string)).toMatch(/\/api\/batch$/u)
  })

  it('空输入不发请求', async () => {
    const fetchImpl = vi.fn()
    const result = await verifyEmails([], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep })
    expect(result.size).toBe(0)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('提交失败时返回空 map（尽力而为，不抛错）', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('network down'))
    const result = await verifyEmails(['a@acme.com'], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep })
    expect(result.size).toBe(0)
  })

  it('轮询超时返回已知结果为空（不无限等）', async () => {
    let clock = 0
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ job_id: 'job-1' }))
      .mockResolvedValue(jsonResponse({ status: 'running', results: [] }))
    const result = await verifyEmails(['a@acme.com'], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noSleep,
      now: () => (clock += 60_000), // 每次推进 60s，很快越过总超时
    })
    expect(result.size).toBe(0)
  })
})
