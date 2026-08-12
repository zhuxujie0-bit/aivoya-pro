import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MemoryBankRouter } from './bank-router.js'
import type { MemoryAccessContext, RecordExperienceInput } from './contracts.js'
import { HindsightMemoryEngine } from './hindsight-engine.js'

type CapturedRequest = Readonly<{
  method: string
  path: string
  authorization?: string
  body?: unknown
}>

const requests: CapturedRequest[] = []
const server = createServer((request, response) => {
  void handleRequest(request, response)
})
let baseUrl: string

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
})

describe('MemoryBankRouter', () => {
  const router = new MemoryBankRouter('platform-global-bank-v1')
  const context: MemoryAccessContext = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    agentId: 'sales-agent',
    actorKind: 'LONG_LIVED',
    actorId: '22222222-2222-4222-8222-222222222222',
    requestId: '33333333-3333-4333-8333-333333333333',
  }

  it('routes private, project, and tenant scopes to distinct opaque banks', () => {
    const agent = router.routeWrite(context, experience({ scope: 'AGENT' }))
    const task = router.routeWrite(context, experience({ scope: 'TASK', taskId: 'task-7' }))
    const project = router.routeWrite(context, experience({ scope: 'PROJECT', projectId: 'project-9' }))
    const tenant = router.routeWrite(context, experience({ scope: 'TENANT' }))

    expect(agent.bankId).toMatch(/^[0-9a-f]{64}$/)
    expect(task.bankId).toBe(agent.bankId)
    expect(new Set([agent.bankId, project.bankId, tenant.bankId])).toHaveLength(3)
    const externalRouting = [agent, task, project, tenant]
      .map(({ bankId, tags }) => ({ bankId, tags }))
    expect(JSON.stringify(externalRouting)).not.toContain(context.tenantId)
    expect(JSON.stringify(externalRouting)).not.toContain(context.agentId)
    expect(task.tags).toHaveLength(2)
  })

  it('recalls agent and current-task memory without exposing another task tag', () => {
    const banks = router.routeRecall(context, {
      query: 'What previously worked?',
      taskId: 'task-7',
      projectId: 'project-9',
      includeGlobal: true,
    })

    expect(banks.map(({ bankClass }) => bankClass)).toEqual(['PRIVATE', 'PROJECT', 'TENANT', 'GLOBAL'])
    expect(banks[0]?.tagGroups).toEqual([{
      or: [
        { tags: [expect.stringMatching(/^scope:/)], match: 'all_strict' },
        { tags: [expect.stringMatching(/^scope:/), expect.stringMatching(/^task:/)], match: 'all_strict' },
      ],
    }])
  })
})

describe('HindsightMemoryEngine', () => {
  it('probes the official readiness endpoint before background work starts', async () => {
    requests.length = 0
    const engine = new HindsightMemoryEngine({ baseUrl, apiToken: 'secret-token', timeoutMs: 1_000 })

    await expect(engine.probe()).resolves.toBeUndefined()

    expect(requests).toEqual([{
      method: 'GET',
      path: '/health',
      authorization: 'Bearer secret-token',
    }])
  })

  it('uses official bank, retain, list, recall, curate, and consolidate contracts', async () => {
    requests.length = 0
    const engine = new HindsightMemoryEngine({ baseUrl, apiToken: 'secret-token', timeoutMs: 1_000 })
    const bank = { bankId: 'a'.repeat(64), bankClass: 'PRIVATE' as const, tags: ['scope:agent'] }

    await engine.ensureBank(bank)
    const retained = await engine.retainExperience({
      bank,
      documentId: '11111111-1111-4111-8111-111111111111',
      content: 'A human correction showed that tolerance must be ±0.02 mm.',
      context: 'reason=HUMAN_CORRECTION; task=task-1',
      timestamp: '2026-08-11T08:00:00.000Z',
    })
    const recalled = await engine.recall({
      bank,
      query: 'What tolerance correction should be reused?',
      maxTokens: 512,
      tagGroups: [{ tags: ['scope:agent'], match: 'all_strict' }],
    })
    await engine.invalidate(bank, retained.externalMemoryIds, 'superseded')
    await engine.consolidate(bank, [['scope:agent']])

    expect(retained.externalMemoryIds).toEqual(['remote-experience-1'])
    expect(recalled).toEqual([
      expect.objectContaining({
        id: 'remote-observation-1', type: 'observation',
        sourceFactIds: ['remote-experience-1'], score: 0.91,
      }),
      expect.objectContaining({
        id: 'remote-experience-1', type: 'experience', sourceFactIds: [], score: 0.72,
      }),
    ])
    expect(requests.map(({ method, path }) => [method, path])).toEqual([
      ['PUT', `/v1/default/banks/${bank.bankId}`],
      ['POST', `/v1/default/banks/${bank.bankId}/memories`],
      ['GET', `/v1/default/banks/${bank.bankId}/memories/list?document_id=11111111-1111-4111-8111-111111111111&limit=100`],
      ['POST', `/v1/default/banks/${bank.bankId}/memories/recall`],
      ['PATCH', `/v1/default/banks/${bank.bankId}/memories/remote-experience-1`],
      ['POST', `/v1/default/banks/${bank.bankId}/consolidate`],
    ])
    expect(requests.every(({ authorization }) => authorization === 'Bearer secret-token')).toBe(true)
    expect(requests[1]?.body).toEqual({
      async: false,
      items: [{
        content: 'A human correction showed that tolerance must be ±0.02 mm.',
        context: 'reason=HUMAN_CORRECTION; task=task-1',
        document_id: '11111111-1111-4111-8111-111111111111',
        observation_scopes: [['scope:agent']],
        tags: ['scope:agent'],
        timestamp: '2026-08-11T08:00:00.000Z',
      }],
    })
    expect(requests[3]?.body).toEqual({
      budget: 'low',
      max_tokens: 512,
      prefer_observations: true,
      query: 'What tolerance correction should be reused?',
      tag_groups: [{ tags: ['scope:agent'], match: 'all_strict' }],
      trace: false,
      types: ['experience', 'observation'],
    })
  })

  it('turns timeouts and malformed responses into safe error codes', async () => {
    const timeoutEngine = new HindsightMemoryEngine({ baseUrl, timeoutMs: 10 })
    await expect(timeoutEngine.recall({
      bank: { bankId: 'slow', bankClass: 'PRIVATE', tags: [] },
      query: 'slow query', maxTokens: 128, tagGroups: [],
    })).rejects.toMatchObject({ code: 'HINDSIGHT_TIMEOUT' })

    const malformedEngine = new HindsightMemoryEngine({ baseUrl, timeoutMs: 1_000 })
    await expect(malformedEngine.recall({
      bank: { bankId: 'malformed', bankClass: 'PRIVATE', tags: [] },
      query: 'malformed query', maxTokens: 128, tagGroups: [],
    })).rejects.toMatchObject({ code: 'HINDSIGHT_INVALID_RESPONSE' })
  })
})

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const bodyText = await readBody(request)
  const captured: CapturedRequest = {
    method: request.method ?? '',
    path: request.url ?? '',
    ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
    ...(bodyText ? { body: JSON.parse(bodyText) as unknown } : {}),
  }
  requests.push(captured)

  if (request.url?.includes('/banks/slow/')) {
    setTimeout(() => sendJson(response, 200, { results: [] }), 100)
    return
  }
  if (request.url?.includes('/banks/malformed/')) {
    sendJson(response, 200, { unexpected: true })
    return
  }
  if (request.method === 'GET' && request.url?.includes('/memories/list')) {
    sendJson(response, 200, {
      items: [{ id: 'remote-experience-1', text: 'Tolerance is ±0.02 mm.', type: 'experience' }],
      total: 1, limit: 100, offset: 0,
    })
    return
  }
  if (request.url?.endsWith('/memories/recall')) {
    sendJson(response, 200, { results: [
      { id: 'remote-observation-1', text: 'Verify corrected tolerances before quoting.', type: 'observation', source_fact_ids: ['remote-experience-1'], scores: { final: 0.91 } },
      { id: 'remote-experience-1', text: 'Tolerance is ±0.02 mm.', type: 'experience', scores: { final: 0.72 } },
    ] })
    return
  }
  if (request.url?.endsWith('/consolidate')) {
    sendJson(response, 200, { operation_id: 'consolidation-1', deduplicated: false })
    return
  }
  if (request.method === 'POST' && request.url?.endsWith('/memories')) {
    sendJson(response, 200, { success: true, bank_id: 'bank', items_count: 1, async: false })
    return
  }
  sendJson(response, 200, {})
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(value))
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

function experience(overrides: Partial<RecordExperienceInput>): RecordExperienceInput {
  return {
    scope: 'AGENT',
    reason: 'IMPORTANT_SUCCESS',
    content: 'A verified task outcome produced a reusable high-value decision.',
    importance: 80,
    occurredAt: '2026-08-11T08:00:00.000Z',
    ...overrides,
  }
}
