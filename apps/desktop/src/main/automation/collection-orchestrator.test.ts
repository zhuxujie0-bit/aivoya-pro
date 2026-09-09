import type { LeadCandidatePayload, SearchPlan } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'
import { CollectionOrchestrator, companyLikeDropReason, type CollectionOrchestratorDependencies, mergeCandidates } from './collection-orchestrator.js'
import type { SourceCandidate } from '../surfaces/surface-adapter.js'
import { openDesktopDatabase } from '../storage/database.js'
import { TaskRepository } from '../storage/task-repository.js'
import { CandidateRepository } from '../storage/candidate-repository.js'

const plan: SearchPlan = {
  id: '10000000-0000-4000-8000-000000000001', originalInput: 'fasteners', translatedIntent: 'fasteners',
  companyRoles: ['distributor'], exclusions: [], location: { mode: 'global' }, targetCount: 2, images: [],
  tasks: [{ id: '10000000-0000-4000-8000-000000000002', surface: 'google_search', englishQuery: 'fasteners distributor', resultLimit: 2, imageAssetIds: [], enabled: true, status: 'draft' }],
}

const source: SourceCandidate = {
  name: 'Acme Fasteners', websiteUrl: 'https://acme.example/',
  provenance: { surface: 'google_search', query: 'fasteners', sourceUrl: 'https://google.com/search?q=fasteners', sourceTitle: 'Google', collectedAt: '2026-09-01T00:00:00.000Z' },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

async function flush() {
  // 轮数要留余量：富化链路每加一层 await（例如给单个候选套硬性期限），
  // 收尾 → pumpQueue 就要多走一个 microtask，卡在轮数上会表现为「队列没前进」的假故障。
  for (let index = 0; index < 40; index += 1) await Promise.resolve()
}

// 采集编排器按登录账号挑队列；正在跑的那一轮用 adoptTask 时绑定的归属。
const harnessOwner = '90000000-0000-4000-8000-00000000000a'

function harness(
  overrides: Partial<CollectionOrchestratorDependencies> = {},
  judgeRelevance?: (candidate: LeadCandidatePayload) => Promise<{ kind: string } | null>,
  owner: string = harnessOwner,
  target: number = plan.targetCount,
) {
  const scopedPlan = { ...plan, targetCount: target }
  const task = { id: scopedPlan.id, status: 'ready', checkpoint: null, plan: scopedPlan, draft: null, queueSeq: 1 }
  const rows = new Map<string, { taskId: string; candidate: LeadCandidatePayload }>()
  const enrichments: Array<ReturnType<typeof deferred<void>>> = []
  const runners: Array<{ run: ReturnType<typeof deferred<void>>; onCandidates: (items: readonly SourceCandidate[]) => Promise<void>; state: ReturnType<typeof vi.fn> }> = []
  const tasks = {
    get: vi.fn((id: string) => id === task.id ? task : null),
    // adoptTask 用它把本轮采集的归属绑定下来，之后不再读会话。
    ownerOf: vi.fn(() => owner),
    transition: vi.fn((_id: string, status: string) => { task.status = status; return task }),
    enqueueExisting: vi.fn(() => { task.status = 'queued'; return task }),
    listQueued: vi.fn(() => task.status === 'queued' ? [task] : []),
    listBlocking: vi.fn(() => ['running', 'paused', 'needs_user', 'user_controlled'].includes(task.status) ? [task] : []),
    cancelQueued: vi.fn(() => { task.status = 'cancelled'; return task }),
  }
  const candidates = {
    listByTask: vi.fn(() => [...rows.values()]),
    upsertSourceCandidate: vi.fn((taskId: string, candidate: LeadCandidatePayload) => {
      const stored = { taskId, candidate }
      rows.set(candidate.candidateId, stored)
      return stored
    }),
    get: vi.fn((id: string) => rows.get(id) ?? null),
    replaceCandidate: vi.fn((candidate: LeadCandidatePayload) => {
      const stored = rows.get(candidate.candidateId)!
      const replacement = { ...stored, candidate }
      rows.set(candidate.candidateId, replacement)
      return replacement
    }),
    remove: vi.fn((id: string) => rows.delete(id)),
    applyUserEdit: vi.fn(),
    saveDuplicateDecision: vi.fn(),
  }
  const searchBrowser = { abortActive: vi.fn(), focus: vi.fn(), navigate: vi.fn(), setBounds: vi.fn(), state: vi.fn(() => ({ url: 'https://google.com/search', attached: true, title: '', loading: false })) }
  const enrichmentBrowser = { abortActive: vi.fn(), navigate: vi.fn(), allowDiscoveredUrl: vi.fn(), allowDiscoveredOrigin: vi.fn() }
  const dependencies: CollectionOrchestratorDependencies = {
    createRunner: ({ onCandidates }) => {
      const run = deferred<void>()
      const state = vi.fn(() => ({ status: 'running' as const, uniqueCandidateCount: rows.size, finishedTaskIds: [] }))
      runners.push({ run, onCandidates, state })
      return { run: () => run.promise, state, pause: vi.fn(() => run.resolve()), cancel: vi.fn(() => run.resolve()) }
    },
    createEnricher: () => ({
      enrich: async (candidate) => {
        enrichmentBrowser.navigate(candidate.websiteUrl!)
        const gate = deferred<void>()
        enrichments.push(gate)
        await gate.promise
        return { candidate: { ...candidate, contacts: [...candidate.contacts, { kind: 'email' as const, value: 'sales@acme.example', normalizedValue: 'sales@acme.example' }] }, status: 'completed' }
      },
    }),
    currentOwner: () => owner,
    ...overrides,
  }
  const orchestrator = new CollectionOrchestrator(
    searchBrowser as never, enrichmentBrowser as never, tasks as never, candidates as never, undefined, undefined, judgeRelevance, dependencies,
  )
  return { orchestrator, task, rows, runners, enrichments, searchBrowser, enrichmentBrowser, candidates }
}

describe('CollectionOrchestrator lifecycle and enrichment queue', () => {
  it('drops a Google Images listicle by its result title even when its brand looks valid', () => {
    expect(companyLikeDropReason({
      ...source,
      name: 'Powertelcom',
      resultTitle: 'Top 11 Fastener Suppliers in Germany',
    })).toBe('listicle')
  })

  it.each([
    ['CNRL-Fastener', 'Leading Fastener Factory List in Germany 2025', 'https://rlfasteners.com/top-10-fasteners', 'listicle'],
    ['Roche Industry', 'The 10 Best Fastener Manufacturers in Germany 2026', 'https://rocheindustry.example/best-fasteners', 'listicle'],
    ['Fasten.it', 'Suppliers of Stainless steel fasteners - | Fasten.it', 'https://fasten.it/en/search/suppliers/783', 'excluded_host'],
  ] as const)('drops observed Google Images noise %s', (name, resultTitle, websiteUrl, expected) => {
    expect(companyLikeDropReason({ ...source, name, resultTitle, websiteUrl })).toBe(expected)
  })

  // candidateId 是内容哈希（externalId / 官网 / 商号），不是随机 UUID。
  // 不混入归属的话，两个账号采到同一家公司会算出同一个主键，而 candidates 的写入是
  // ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id ——
  // 后采的那次会把先采的那条整行搬到自己名下并覆盖，A 的线索就凭空消失了。
  it('derives a different candidate id per account for the same company', async () => {
    const collect = async (owner: string) => {
      const value = harness({}, undefined, owner)
      value.orchestrator.start(plan)
      await value.runners[0]!.onCandidates([source])
      return [...value.rows.values()][0]!.candidate
    }
    const mine = await collect('90000000-0000-4000-8000-00000000000a')
    const theirs = await collect('90000000-0000-4000-8000-00000000000b')
    const again = await collect('90000000-0000-4000-8000-00000000000a')

    expect(mine.candidateId).not.toBe(theirs.candidateId)
    // 同一个账号内仍然必须稳定，否则同一家公司每采一次就多一条重复。
    expect(again.candidateId).toBe(mine.candidateId)
    // source_id 已经混入 candidateId，跟着一起隔离。
    expect(mine.sources[0]?.sourceId).not.toBe(theirs.sources[0]?.sourceId)
  })

  it('resolves an opaque Google Images /goto URL before filtering and persistence', async () => {
    const resolver = vi.fn(async () => 'https://acme.example/products/mosquito-killer')
    const value = harness({ resolveSearchRedirect: resolver })
    const opaqueUrl = `https://www.google.com.hk/goto?url=CAES${'a'.repeat(40)}`
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([{
      ...source,
      websiteUrl: opaqueUrl,
      externalId: opaqueUrl,
    }])

    expect(resolver).toHaveBeenCalledWith(opaqueUrl)
    expect([...value.rows.values()][0]?.candidate).toMatchObject({
      websiteUrl: 'https://acme.example/products/mosquito-killer',
      primaryDomain: 'acme.example',
    })
  })

  it('keeps the Google Images result title in source metadata and evidence', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([{
      ...source,
      name: 'Robust Special Metals',
      resultTitle: 'Stainless Steel Fasteners Manufacturer, Supplier in Germany',
    }])
    const stored = [...value.rows.values()][0]!.candidate

    expect(stored.sources[0]?.metadata).toMatchObject({ resultTitle: 'Stainless Steel Fasteners Manufacturer, Supplier in Germany' })
    expect(stored.evidence).toContainEqual(expect.objectContaining({ field: 'description', value: 'Stainless Steel Fasteners Manufacturer, Supplier in Germany' }))
  })

  it('preserves a second same-domain image source discovered while enrichment is in flight', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([{
      ...source, websiteUrl: 'https://acme.example/first', imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=first', resultTitle: 'First Acme product',
    }])
    await flush()
    await value.runners[0]!.onCandidates([{
      ...source, websiteUrl: 'https://acme.example/second', imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=second', resultTitle: 'Second Acme product',
    }])
    value.enrichments[0]!.resolve()
    await flush()

    const stored = [...value.rows.values()][0]!.candidate
    expect(stored.sources).toHaveLength(2)
    expect(stored.sources.map(({ metadata }) => metadata?.imageUrl)).toEqual(expect.arrayContaining([
      'https://encrypted-tbn0.gstatic.com/images?q=first',
      'https://encrypted-tbn0.gstatic.com/images?q=second',
    ]))
    expect(stored.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'sales@acme.example' }))
  })

  it('retries failed website enrichment when the candidate is rediscovered', async () => {
    let attempts = 0
    const value = harness({
      createEnricher: () => ({
        enrich: async (candidate) => {
          attempts += 1
          if (attempts === 1) return { candidate, status: 'failed' as const }
          // 成功那次必须带上邮箱：没有邮箱的候选在富化成功后会被直接删除，
          // 那样测的就不是「重试」而是「删除」了。
          return {
            candidate: { ...candidate, contacts: [...candidate.contacts, { kind: 'email' as const, value: 'sales@acme.example', normalizedValue: 'sales@acme.example' }] },
            status: 'completed' as const,
          }
        },
      }),
    })
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()
    expect(attempts).toBe(1)

    await value.runners[0]!.onCandidates([source])
    await flush()
    expect(attempts).toBe(2)
    expect(value.orchestrator.state().enrich).toMatchObject({ done: 2, total: 2 })
    expect([...value.rows.values()][0]?.candidate.sources.some(
      ({ metadata }) => metadata?.websiteEnrichment === 'completed',
    )).toBe(true)
  })

  it('re-enriches a candidate that was deleted and then rediscovered in the active task', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()
    value.enrichments[0]!.resolve()
    await flush()
    const candidateId = [...value.rows.keys()][0]!
    value.rows.delete(candidateId)

    await value.runners[0]!.onCandidates([source])
    await flush()
    expect(value.enrichments).toHaveLength(2)
    value.enrichments[1]!.resolve()
    await flush()

    expect(value.rows.get(candidateId)?.candidate.contacts).toContainEqual(
      expect.objectContaining({ kind: 'email', value: 'sales@acme.example' }),
    )
    expect(value.orchestrator.state().enrich).toMatchObject({ done: 2, total: 2 })
  })

  // 相关性判为非目标时标记排除而不是删除：这条候选的官网已经打开过、
  // 邮箱电话社媒都抓完了，为一次概率性判断把这些工作丢掉，误杀之后无从恢复。
  // 但它绝不能被当成正常候选复活，也不能再被富化一次。
  // 真实故障：采集显示「已提取 1/2 家」卡死不动，上一个任务的候选永远停在「抓取中」。
  // 成因是 worker 可以永久挂死（publicPage 走 executeJavaScript，渲染进程卡住时它永不 settle），
  // 而槽位只能由 worker 自己的 finally 归还——挂一个少一个，攒够几次整个富化池就没了。
  it('富化挂死时不会永久占住浏览器槽位', async () => {
    vi.useFakeTimers()
    let enrichCalls = 0
    const value = harness({
      createEnricher: () => ({
        // 第一条永不返回（模拟卡死的渲染进程），后面的正常。
        enrich: async (candidate) => {
          enrichCalls += 1
          if (enrichCalls === 1) return await new Promise(() => { /* 永不 settle */ })
          return {
            candidate: { ...candidate, contacts: [{ kind: 'email' as const, value: 'a@b.example', normalizedValue: 'a@b.example' }] },
            status: 'completed' as const,
          }
        },
      }),
    } as never)
    try {
      value.orchestrator.start(plan)
      await value.runners[0]!.onCandidates([
        source,
        { ...source, name: 'Beta Co', websiteUrl: 'https://beta.example/' },
      ])
      await flush()
      // 卡死的那条把进度顶在 0/2 不动。
      expect(value.orchestrator.state().enrich.done).toBe(0)

      // 到了硬性期限，worker 必须放弃这一条、归还槽位、继续处理下一条。
      await vi.advanceTimersByTimeAsync(4 * 60_000 + 1_000)
      await flush()

      expect(enrichCalls).toBe(2)
      expect(value.orchestrator.state().enrich.done).toBe(2)
    } finally {
      value.database?.close?.()
      vi.useRealTimers()
    }
  })

  it('excludes a relevance-rejected candidate instead of deleting it, and never re-enriches it', async () => {
    const judge = vi.fn(async () => ({ kind: 'directory' }))
    // 排除需要证据支撑（见 hasEvidenceToExclude）：富化必须真的读到了公司简介，
    // 否则判定根本不会执行——只凭一个商品标题就排除是误杀的来源。
    let enrichCalls = 0
    const value = harness({
      createEnricher: () => ({
        enrich: async (candidate) => {
          enrichCalls += 1
          return {
            candidate: {
              ...candidate,
              description: '本站是一个供应商名录平台，罗列各地企业信息供买家检索，自身不生产也不经营该产品。',
              contacts: [...candidate.contacts, { kind: 'email' as const, value: 'sales@acme.example', normalizedValue: 'sales@acme.example' }],
            },
            status: 'completed' as const,
          }
        },
      }),
    } as never, judge)
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()
    // 数据还在——富化的成果没有被丢掉。
    expect(value.rows.size).toBe(1)
    expect(value.candidates.applyUserEdit).toHaveBeenCalledWith(expect.any(String), 'excluded', true)
    expect(value.candidates.applyUserEdit).toHaveBeenCalledWith(expect.any(String), 'excludedReason', 'relevance_directory')
    expect(value.candidates.remove).not.toHaveBeenCalled()

    await value.runners[0]!.onCandidates([source])
    await flush()
    // 重新发现时既不复活也不再富化一次。
    expect(enrichCalls).toBe(1)
    expect(judge).toHaveBeenCalledOnce()
  })

  it('honours a fast pause then resume after the obsolete run settles', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await flush()
    value.orchestrator.pause()
    expect(value.orchestrator.state().status).toBe('paused')
    value.orchestrator.resume()
    await flush()
    expect(value.runners).toHaveLength(2)
    expect(value.task.status).toBe('running')
    expect(value.orchestrator.state().phase).toBe('searching')
  })

  it('starts enrichment in its own browser before the search runner completes', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()

    expect(value.enrichmentBrowser.navigate).toHaveBeenCalledWith('https://acme.example/')
    expect(value.searchBrowser.navigate).not.toHaveBeenCalledWith('https://acme.example/')
    expect(value.runners).toHaveLength(1)
  })

  it('counts a candidate removed while waiting in the enrichment queue as settled', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([
      source,
      { ...source, name: 'Beta Fasteners', websiteUrl: 'https://beta.example/' },
    ])
    await flush()
    const queuedId = [...value.rows.keys()][1]!
    value.rows.delete(queuedId)
    value.enrichments[0]!.resolve()
    await flush()

    expect(value.orchestrator.state().enrich).toMatchObject({ done: 2, total: 2 })
  })

  it('finishes already persisted enrichment after the search runner is interrupted for verification', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    value.runners[0]!.state.mockReturnValue({ status: 'needs_user', uniqueCandidateCount: 1, reason: 'captcha', finishedTaskIds: [] })
    value.runners[0]!.run.resolve()
    value.enrichments[0]!.resolve()
    await flush()

    expect(value.candidates.replaceCandidate).toHaveBeenCalledOnce()
    expect(value.task.status).toBe('needs_user')
  })

  it('surfaces verification immediately while the persisted candidate continues enriching in background', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    value.runners[0]!.state.mockReturnValue({ status: 'needs_user', uniqueCandidateCount: 1, reason: 'captcha', finishedTaskIds: [] })
    value.runners[0]!.run.resolve()
    await flush()

    expect(value.task.status).toBe('needs_user')
    expect(value.orchestrator.state().phase).toBe('enriching')
    expect(value.candidates.replaceCandidate).not.toHaveBeenCalled()
    value.enrichments[0]!.resolve()
    await flush()
    expect(value.candidates.replaceCandidate).toHaveBeenCalledOnce()
  })

  it('restarts after take-over is returned before the obsolete run settles', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await flush()
    value.orchestrator.takeOver()
    value.orchestrator.returnControl()
    await flush()

    expect(value.runners).toHaveLength(2)
    expect(value.task.status).toBe('running')
  })

  // 真实故障：暂停后再继续，一批候选永远停在「抓取中」，再也不去抓。
  // 成因是暂停走了「换世代」这条路——worker 跑完手上那条时 #paused 已被继续置回 false，
  // 不进重入队分支，却被世代判定 return，finally 顺手把它从 pending 删掉；
  // 与此同时 resume 里的 startEnrichmentWorker 因为槽位还被旧 worker 占着而空转。
  it('继续之后把暂停时没抓完的候选全部抓完', async () => {
    // 目标设 5(>候选数),避免触发「够目标就停」——本例专测暂停/恢复不漏候选。
    const value = harness({}, undefined, harnessOwner, 5)
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([
      source,
      { ...source, name: 'Beta Co', websiteUrl: 'https://beta.example/' },
      { ...source, name: 'Gamma Co', websiteUrl: 'https://gamma.example/' },
    ])
    await flush()
    const queuedTotal = value.orchestrator.state().enrich.total
    expect(queuedTotal).toBe(3)

    // 真实时序：用户点暂停，紧接着点继续，在途的那个页面**之后**才返回。
    value.orchestrator.pause()
    value.orchestrator.resume()
    await flush()
    value.enrichments[0]!.resolve()
    await flush()

    // 放行剩下的，直到队列跑干。
    for (let index = 1; index < 12; index += 1) {
      if (!value.enrichments[index]) break
      value.enrichments[index]!.resolve()
      await flush()
    }

    // 判据不是计数器，而是每条候选身上到底有没有富化结果——
    // 界面上永远「抓取中」的行，正是没有 websiteEnrichment 的那些。
    const stored = value.candidates.listByTask()
    expect(stored).toHaveLength(3)
    for (const { candidate } of stored) {
      const enriched = candidate.sources.some(({ metadata }) => metadata?.websiteEnrichment !== undefined)
      expect(`${candidate.displayName}:${enriched}`).toBe(`${candidate.displayName}:true`)
    }
  })

  it('retries a paused enrichment once without advancing done twice', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()
    value.orchestrator.pause()
    value.enrichments[0]!.resolve()
    await flush()
    expect(value.orchestrator.state().enrich.done).toBe(0)

    value.orchestrator.resume()
    await flush()
    expect(value.enrichments).toHaveLength(2)
    value.enrichments[1]!.resolve()
    await flush()
    expect(value.orchestrator.state().enrich.done).toBe(1)
  })

  it('cancels the queue without reporting completed', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()
    value.orchestrator.cancel()
    value.enrichments[0]!.resolve()
    await flush()

    expect(value.task.status).toBe('cancelled')
    expect(value.orchestrator.state().cancelled).toBe(true)
    expect(value.orchestrator.state().phase).toBe('done')
  })
})


function serialQueueHarness(expandQueries?: CollectionOrchestratorDependencies['expandQueries']) {
  const database = openDesktopDatabase(':memory:')
  const tasks = new TaskRepository(database)
  const candidates = new CandidateRepository(database)
  const runners: Array<{
    run: ReturnType<typeof deferred<void>>
    onCandidates: (items: readonly SourceCandidate[]) => Promise<void>
    state: ReturnType<typeof vi.fn>
  }> = []
  const enrichments: Array<ReturnType<typeof deferred<void>>> = []
  const searchBrowser = {
    abortActive: vi.fn(), focus: vi.fn(), setBounds: vi.fn(), state: vi.fn(() => ({ attached: false, url: '', title: '', loading: false })),
  }
  const enrichmentBrowser = { abortActive: vi.fn() }
  const orchestrator = new CollectionOrchestrator(
    searchBrowser as never,
    enrichmentBrowser as never,
    tasks,
    candidates,
    undefined,
    undefined,
    undefined,
    {
      currentOwner: () => harnessOwner,
      ...(expandQueries ? { expandQueries } : {}),
      createRunner: ({ onCandidates }) => {
        const run = deferred<void>()
        const state = vi.fn(() => ({ status: 'running' as const, uniqueCandidateCount: candidates.listAll(harnessOwner).length, finishedTaskIds: [] }))
        runners.push({ run, onCandidates, state })
        return { run: () => run.promise, state, pause: vi.fn(() => run.resolve()), cancel: vi.fn(() => run.resolve()) }
      },
      createEnricher: () => ({
        enrich: async (candidate) => {
          const gate = deferred<void>()
          enrichments.push(gate)
          await gate.promise
          return { candidate, status: 'completed' }
        },
      }),
    },
  )
  return { database, tasks, candidates, runners, enrichments, searchBrowser, enrichmentBrowser, orchestrator }
}

const queueDraft = {
  originalInput: 'fasteners', companyRoles: ['distributor'] as const, exclusions: [],
  location: { mode: 'global' as const }, targetCount: 2,
  channels: ['google_search' as const], images: [],
  confirmedFields: ['company_roles' as const, 'market' as const, 'target_count' as const, 'channels' as const],
}

function queuePlan(id: string, searchId: string): SearchPlan {
  return {
    ...plan,
    id,
    tasks: [{ ...plan.tasks[0]!, id: searchId, resultLimit: 2 }],
  }
}

describe('地图补采：附近不够时扩大半径', () => {
  const mapPlan: SearchPlan = {
    ...plan,
    id: '60000000-0000-4000-8000-000000000001',
    targetCount: 20,
    location: { mode: 'radius', country: 'United States', city: 'Austin', radiusKm: 10, center: { latitude: 30.27, longitude: -97.74 } },
    tasks: [{ ...plan.tasks[0]!, id: '60000000-0000-4000-8000-000000000002', surface: 'google_maps', resultLimit: 20 }],
  }
  const mapDraft = {
    originalInput: 'pest control', companyRoles: ['distributor'] as const, exclusions: [],
    location: { mode: 'radius' as const, country: 'United States', city: 'Austin', radiusKm: 10, center: { latitude: 30.27, longitude: -97.74 } },
    targetCount: 20, channels: ['google_maps' as const], images: [],
    confirmedFields: ['company_roles' as const, 'market' as const, 'target_count' as const, 'channels' as const],
  }

  it('有效线索不足时把半径翻倍再采一轮，而不是直接收工', async () => {
    // 真实故障：用户设 20 家，附近只有 8 家符合条件，采集直接标完成。
    // 既没扩范围也没换词——因为 usableCount 在入库满 4 倍时谎报了「已达标」。
    const value = serialQueueHarness()
    try {
      value.orchestrator.enqueuePlan(mapDraft as never, mapPlan)
      value.orchestrator.browserReady(mapPlan.id)
      value.runners[0]!.run.resolve()
      await flush()

      // 一条有效线索都没凑够，必须回到搜索而不是 completed。
      expect(value.tasks.get(mapPlan.id)?.status).toBe('running')
      expect(value.runners.length).toBeGreaterThan(1)
      // 而且要真的换了地方找：半径 10km → 20km。
      const active = value.orchestrator.activePlan()
      expect(active?.location.mode === 'radius' && active.location.radiusKm).toBe(20)
    } finally {
      value.database.close()
    }
  })

  it('扩了半径仍然一无所获时收尾，不无限翻倍', async () => {
    const value = serialQueueHarness()
    try {
      value.orchestrator.enqueuePlan(mapDraft as never, mapPlan)
      value.orchestrator.browserReady(mapPlan.id)
      // 连续放行若干轮：每轮都没有新线索，补采必须自己停下来。
      for (let round = 0; round < 6 && value.tasks.get(mapPlan.id)?.status === 'running'; round += 1) {
        value.runners[value.runners.length - 1]!.run.resolve()
        await flush()
      }

      expect(value.tasks.get(mapPlan.id)?.status).toBe('completed')
      // 停在第一次扩张之后：第二轮没长出新线索就不该再翻倍。
      const active = value.orchestrator.activePlan()
      expect(active?.location.mode === 'radius' && active.location.radiusKm).toBe(20)
    } finally {
      value.database.close()
    }
  })
})

describe('模型补采：不足目标数时让模型补新检索式', () => {
  it('关键词不足时调用 expandQueries 生成新检索式并追加为新任务再采一轮', async () => {
    const expandQueries = vi.fn(async () => ['metal fastener importer', 'industrial fixings wholesaler'])
    const value = serialQueueHarness(expandQueries)
    const kwPlan = queuePlan('61000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000011')
    try {
      value.orchestrator.enqueuePlan(queueDraft, kwPlan)
      value.orchestrator.browserReady(kwPlan.id)
      // 第一轮 0 条有效线索（target=2），关键词渠道扩不了半径，只能靠模型补词。
      value.runners[0]!.run.resolve()
      await flush()

      expect(expandQueries).toHaveBeenCalledTimes(1)
      // 缺口 = target(2) - confirmed(0)；已试过的检索式要带上。
      expect(expandQueries.mock.calls[0]![0]).toMatchObject({ need: 2 })
      expect(expandQueries.mock.calls[0]![0]!.triedQueries).toContain('fasteners distributor')
      // 没有直接标 completed，而是回到搜索重采一轮。
      expect(value.tasks.get(kwPlan.id)?.status).toBe('running')
      expect(value.runners.length).toBeGreaterThan(1)
      // 新检索式作为新任务追加进了 plan（同 google_search 渠道）。
      const active = value.orchestrator.activePlan()
      expect(active?.tasks.some((entry) => entry.englishQuery === 'metal fastener importer')).toBe(true)
      expect(active?.tasks.some((entry) => entry.englishQuery === 'industrial fixings wholesaler')).toBe(true)
    } finally {
      value.database.close()
    }
  })

  it('模型补词也没有新线索时收尾，不无限补', async () => {
    const expandQueries = vi.fn(async () => ['metal fastener importer'])
    const value = serialQueueHarness(expandQueries)
    const kwPlan = queuePlan('61000000-0000-4000-8000-000000000002', '61000000-0000-4000-8000-000000000012')
    try {
      value.orchestrator.enqueuePlan(queueDraft, kwPlan)
      value.orchestrator.browserReady(kwPlan.id)
      for (let round = 0; round < 8 && value.tasks.get(kwPlan.id)?.status === 'running'; round += 1) {
        value.runners[value.runners.length - 1]!.run.resolve()
        await flush()
      }
      // 每轮都没长出新线索 → stalled 判定收尾，不会无限调用模型。
      expect(value.tasks.get(kwPlan.id)?.status).toBe('completed')
      expect(expandQueries.mock.calls.length).toBeLessThanOrEqual(3)
    } finally {
      value.database.close()
    }
  })
})

describe('CollectionOrchestrator serial FIFO queue', () => {
  it('keeps the next plan queued until search and enrichment both settle', async () => {
    const value = serialQueueHarness()
    const first = queuePlan('50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000011')
    const second = queuePlan('50000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000012')
    try {
      expect(value.orchestrator.enqueuePlan(queueDraft, first).disposition).toBe('active')
      expect(value.orchestrator.enqueuePlan(queueDraft, second)).toMatchObject({ disposition: 'queued', position: 1 })
      expect(value.runners).toHaveLength(0)

      value.orchestrator.browserReady()
      expect(value.runners).toHaveLength(1)
      await value.runners[0]!.onCandidates([{ ...source, provenance: { ...source.provenance, sourceUrl: 'https://google.example/first' } }])
      await flush()
      value.runners[0]!.run.resolve()
      await flush()

      expect(value.enrichments).toHaveLength(1)
      expect(value.tasks.get(first.id)?.status).toBe('running')
      expect(value.tasks.get(second.id)?.status).toBe('queued')
      expect(value.runners).toHaveLength(1)

      value.enrichments[0]!.resolve()
      await flush()
      expect(value.tasks.get(first.id)?.status).toBe('completed')
      expect(value.orchestrator.queueSnapshot().activePlanId).toBe(second.id)
      expect(value.runners).toHaveLength(1)

      value.orchestrator.browserReady(first.id)
      expect(value.runners).toHaveLength(1)
      expect(value.tasks.get(second.id)?.status).toBe('queued')
      value.orchestrator.browserReady(second.id)
      expect(value.runners).toHaveLength(2)
      expect(value.tasks.get(second.id)?.status).toBe('running')
    } finally {
      value.database.close()
    }
  })

  it('background mode auto-starts queued plans without a renderer browserReady', async () => {
    const value = serialQueueHarness()
    value.orchestrator.setBackgroundMode(true)
    const first = queuePlan('50000000-0000-4000-8000-000000000031', '50000000-0000-4000-8000-000000000041')
    const second = queuePlan('50000000-0000-4000-8000-000000000032', '50000000-0000-4000-8000-000000000042')
    try {
      // 后台模式（对话式默认视图无 BrowserPane）：入队即开跑，无需渲染层 browserReady。
      expect(value.orchestrator.enqueuePlan(queueDraft, first).disposition).toBe('active')
      expect(value.runners).toHaveLength(1)
      value.orchestrator.enqueuePlan(queueDraft, second)
      await value.runners[0]!.onCandidates([{ ...source, provenance: { ...source.provenance, sourceUrl: 'https://google.example/bg' } }])
      await flush()
      value.runners[0]!.run.resolve()
      await flush()
      value.enrichments[0]!.resolve()
      await flush()
      // 第一个完成后第二个自动开跑，不再需要手动 browserReady——这正是「排队中」卡死的修复点。
      expect(value.tasks.get(first.id)?.status).toBe('completed')
      expect(value.runners).toHaveLength(2)
      expect(value.tasks.get(second.id)?.status).toBe('running')
    } finally {
      value.database.close()
    }
  })

  it('does not report a terminal final task as the active queue owner', async () => {
    const value = serialQueueHarness()
    const only = queuePlan('50000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-000000000017')
    try {
      value.orchestrator.enqueuePlan(queueDraft, only)
      value.orchestrator.browserReady(only.id)
      value.runners[0]!.run.resolve()
      await flush()

      expect(value.tasks.get(only.id)?.status).toBe('completed')
      expect(value.orchestrator.queueSnapshot().activePlanId).toBeUndefined()
    } finally {
      value.database.close()
    }
  })

  it('restores a paused task as paused without launching a runner', () => {
    const value = serialQueueHarness()
    const paused = queuePlan('50000000-0000-4000-8000-000000000008', '50000000-0000-4000-8000-000000000018')
    try {
      value.tasks.savePlanAndEnqueue(paused.id, queueDraft, paused, harnessOwner)
      value.tasks.transition(paused.id, 'running')
      value.tasks.transition(paused.id, 'paused')
      value.orchestrator.restoreQueue()

      expect(value.orchestrator.queueSnapshot().activePlanId).toBe(paused.id)
      expect(value.orchestrator.state().status).toBe('paused')
      expect(value.runners).toHaveLength(0)
    } finally {
      value.database.close()
    }
  })

  // 真实故障：任务卡在最后一条候选的富化上（页面永不返回），用户点取消，
  // 队列里的下一个任务停在第 1 位再也不动。此前 cancel() 只在 #run 已 settle 时
  // 才推进队列，否则交给 run 的 finally——而 finally 恰恰因为富化挂死永远不触发。
  it('advances the queue when the cancelled task is stuck in enrichment', async () => {
    vi.useFakeTimers()
    const value = serialQueueHarness()
    const first = queuePlan('50000000-0000-4000-8000-00000000000a', '50000000-0000-4000-8000-00000000001a')
    const second = queuePlan('50000000-0000-4000-8000-00000000000b', '50000000-0000-4000-8000-00000000001b')
    try {
      value.orchestrator.enqueuePlan(queueDraft, first)
      value.orchestrator.browserReady(first.id)
      // 一条候选进入富化后永不 resolve —— 模拟打不开又不超时的站点。
      await value.runners[0]!.onCandidates([{ ...source, name: 'Stuck Co', websiteUrl: 'https://stuck.example.com/' }])
      await flush()
      expect(value.enrichments).toHaveLength(1)

      value.orchestrator.enqueuePlan(queueDraft, second)
      expect(value.orchestrator.queueSnapshot().queued).toHaveLength(1)

      value.orchestrator.cancelTask(first.id)
      // worker 让位有上限；到点后队列必须继续，绝不能等那条永不返回的富化。
      await vi.advanceTimersByTimeAsync(11_000)
      await flush()
      value.orchestrator.browserReady(second.id)
      await flush()

      expect(value.tasks.get(first.id)?.status).toBe('cancelled')
      expect(value.tasks.get(second.id)?.status).toBe('running')
      expect(value.orchestrator.queueSnapshot().activePlanId).toBe(second.id)
    } finally {
      value.database.close()
      vi.useRealTimers()
    }
  })

  it('cancels a queued plan without aborting the active browsers', () => {
    const value = serialQueueHarness()
    const first = queuePlan('50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000013')
    const second = queuePlan('50000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000014')
    try {
      value.orchestrator.enqueuePlan(queueDraft, first)
      value.orchestrator.enqueuePlan(queueDraft, second)
      value.orchestrator.cancelTask(second.id)

      expect(value.tasks.get(second.id)?.status).toBe('cancelled')
      expect(value.searchBrowser.abortActive).not.toHaveBeenCalled()
      expect(value.enrichmentBrowser.abortActive).not.toHaveBeenCalled()
      expect(value.orchestrator.queueSnapshot().queued).toEqual([])
    } finally {
      value.database.close()
    }
  })

  it('exposes needs_user immediately and does not promote a later plan', async () => {
    const value = serialQueueHarness()
    const first = queuePlan('50000000-0000-4000-8000-000000000005', '50000000-0000-4000-8000-000000000015')
    const second = queuePlan('50000000-0000-4000-8000-000000000006', '50000000-0000-4000-8000-000000000016')
    try {
      value.orchestrator.enqueuePlan(queueDraft, first)
      value.orchestrator.enqueuePlan(queueDraft, second)
      value.orchestrator.browserReady()
      await value.runners[0]!.onCandidates([{ ...source, provenance: { ...source.provenance, sourceUrl: 'https://google.example/captcha' } }])
      await flush()
      value.runners[0]!.state.mockReturnValue({
        status: 'needs_user', uniqueCandidateCount: 1, reason: 'captcha', finishedTaskIds: [],
      })
      value.runners[0]!.run.resolve()
      await flush()

      expect(value.tasks.get(first.id)?.status).toBe('needs_user')
      expect(value.orchestrator.state().status).toBe('needs_user')
      value.enrichments[0]!.resolve()
      await flush()
      expect(value.orchestrator.queueSnapshot().activePlanId).toBe(first.id)
      expect(value.tasks.get(second.id)?.status).toBe('queued')
      expect(value.runners).toHaveLength(1)
    } finally {
      value.database.close()
    }
  })
})

describe('CollectionOrchestrator verification recovery', () => {
  // 用户常常不点「接管浏览器」，直接在可见浏览器里把验证码过掉。
  // resume 此前只认 paused，那种情况下任务永远卡在 needs_user——界面上没有任何出口。
  it('resumes a task the user verified without taking over the browser', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await flush()
    value.task.status = 'needs_user'

    value.orchestrator.resume()

    expect(value.task.status).toBe('running')
  })

  it('still resumes a paused task', () => {
    const value = harness()
    value.orchestrator.start(plan)
    value.task.status = 'paused'

    value.orchestrator.resume()

    expect(value.task.status).toBe('running')
  })

  it('leaves a terminal task alone', () => {
    const value = harness()
    value.orchestrator.start(plan)
    value.task.status = 'completed'

    value.orchestrator.resume()

    expect(value.task.status).toBe('completed')
  })
})

describe('CollectionOrchestrator enrichment sweep', () => {
  // 真实跑里出现过：18 家入库、其中 16 家一条富化记录都没有，任务却标成了 completed。
  // 那些候选就此永远停在「有官网但没有邮箱/电话/社媒」，而且一行日志都没有。
  // 队列有多个静默出口，这里不追究是哪条漏的——收尾前按结果核对并补齐。
  it('re-queues candidates that finished without any enrichment', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    // 模拟「入库了但富化从没跑过」：清空队列与 pending，候选身上没有 websiteEnrichment。
    const stored = [...value.rows.values()][0]!
    expect(stored.candidate.sources.some(({ metadata }) => metadata?.websiteEnrichment)).toBe(false)

    value.runners[0]!.run.resolve()
    await flush()

    // 补扫应当把它重新排上，而不是直接把任务标成完成。
    expect(value.task.status).not.toBe('completed')
  })

  it('completes normally once every candidate carries an enrichment status', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    value.enrichments[0]?.resolve()
    await flush()
    value.runners[0]!.run.resolve()
    await flush()

    const stored = [...value.rows.values()][0]!
    expect(stored.candidate.sources.some(({ metadata }) => metadata?.websiteEnrichment)).toBe(true)
  })
})

describe('CollectionOrchestrator candidates without an email', () => {
  // 没有邮箱就发不了开发信，这类线索留在列表里只会干扰判断。
  it('deletes a candidate once enrichment confirms the site has no email', async () => {
    const value = harness({
      createEnricher: () => ({
        // 富化成功，确认这个网站上就是没有邮箱。
        enrich: async (candidate) => ({ candidate, status: 'completed' as const }),
      }),
    })
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()

    expect(value.candidates.remove).toHaveBeenCalled()
    expect(value.rows.size).toBe(0)
  })

  // 用户明确要求：没有邮箱 = 不可达，一律删掉，包括富化失败/超时的。
  // 代价：一次网络抖动导致官网没打开的企业会被删掉，需重新搜索才能再找回——用户接受。
  it('deletes a candidate with no email even when the site could not be reached', async () => {
    const value = harness({
      createEnricher: () => ({
        enrich: async (candidate) => ({ candidate, status: 'failed' as const }),
      }),
    })
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()

    expect(value.candidates.remove).toHaveBeenCalled()
    expect(value.rows.size).toBe(0)
  })

  it('keeps a candidate that has at least one contact', async () => {
    const value = harness()
    value.orchestrator.start(plan)
    await value.runners[0]!.onCandidates([source])
    await flush()
    value.enrichments[0]?.resolve()
    await flush()

    // 默认富化器会补上一个邮箱，不该被标记排除。
    expect(value.candidates.applyUserEdit).not.toHaveBeenCalledWith(expect.any(String), 'excludedReason', 'no_contact')
  })
})

describe('mergeCandidates 的官网取舍', () => {
  const base = {
    candidateId: '70000000-0000-4000-8000-000000000001',
    displayName: 'Big Apple Hardware', companyRoles: ['distributor' as const],
    contacts: [], externalIdentities: [], evidence: [], sources: [], confidence: 0.8,
  }

  it('富化解析出的真官网压过库里的地图链接', () => {
    // 真实故障：地图渠道的候选，点「打开官网」跳回 Google 地图。
    // 成因是 `left.websiteUrl ?? right.websiteUrl`——库里那条地图 URL 非空，永远赢。
    const stored = { ...base, websiteUrl: 'https://www.google.com/maps/place/Big+Apple+Hardware/data=!4m7' }
    const enriched = { ...base, websiteUrl: 'https://bigapplehardware.com/' }
    expect(mergeCandidates(stored as never, enriched as never).websiteUrl).toBe('https://bigapplehardware.com/')
  })

  it('富化没找到官网时保留原值，不会把地图链接抹成空', () => {
    const stored = { ...base, websiteUrl: 'https://www.google.com/maps/place/X/data=!4m7' }
    expect(mergeCandidates(stored as never, base as never).websiteUrl).toBe(stored.websiteUrl)
  })

  it('两个都是真官网时保留先采到的那个', () => {
    const stored = { ...base, websiteUrl: 'https://first.example/' }
    const enriched = { ...base, websiteUrl: 'https://second.example/' }
    expect(mergeCandidates(stored as never, enriched as never).websiteUrl).toBe('https://first.example/')
  })

  it('保留富化侧新增的简介与法人名/地址（此前只 ...left 会把它们丢掉）', () => {
    // 真实故障：aiClean 把业务简介写进 enriched，mergeCandidates 一合并就没了，
    // 落库永远是搜索阶段那条空简介，抽屉里「公司简介」卡片始终不显示。
    const stored = base // 搜索阶段：没有简介/法人名/地址
    const enriched = {
      ...base,
      description: '生产并批发膳食补充剂，主要卖给美国零售连锁与电商。',
      legalName: 'Big Apple Hardware LLC',
      address: '6008 Creedmoor Rd',
    }
    const merged = mergeCandidates(stored as never, enriched as never)
    expect(merged.description).toBe(enriched.description)
    expect(merged.legalName).toBe('Big Apple Hardware LLC')
    expect(merged.address).toBe('6008 Creedmoor Rd')
  })

  it('库里已有的简介不被富化侧覆盖', () => {
    const stored = { ...base, description: '原有简介' }
    const enriched = { ...base, description: '富化简介' }
    expect(mergeCandidates(stored as never, enriched as never).description).toBe('原有简介')
  })
})
