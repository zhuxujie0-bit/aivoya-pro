import { createHash } from 'node:crypto'
import type { LeadCandidatePayload, SearchPlan } from '@aivoya/contracts'
import type { BrowserHost } from './browser-host.js'
import type { CandidateRepository } from '../storage/candidate-repository.js'
import type { TaskRepository } from '../storage/task-repository.js'
import { createSurfaceRegistry } from '../surfaces/surface-registry.js'
import { SurfaceRunner } from '../surfaces/surface-runner.js'
import { betterDisplayName, looksLikeGarbageName } from '../extraction/company-name.js'
import { regionFromCountryName } from '../extraction/contact-extractor.js'
import { isExcludedHost, looksLikeListicle } from '../extraction/official-site-ranker.js'
import type { SourceCandidate } from '../surfaces/surface-adapter.js'
import { SiteEnricher } from '../extraction/site-enricher.js'
import { decideDuplicate } from '../extraction/deduplicator.js'
import type { DesktopTelemetry } from '../telemetry.js'

export class CollectionOrchestrator {
  #runner: SurfaceRunner | undefined
  #plan: SearchPlan | undefined
  #run: Promise<void> | undefined
  #userControlled = false

  constructor(
    private readonly browser: BrowserHost,
    private readonly tasks: TaskRepository,
    private readonly candidates: CandidateRepository,
    private readonly telemetry?: DesktopTelemetry,
    private readonly aiClean?: (candidate: LeadCandidatePayload) => Promise<LeadCandidatePayload>,
    // 行业相关性判定：域名黑名单拦不住“是真公司但不是目标行业”的混入（如律所写行业报告）。
    private readonly judgeRelevance?: (
      candidate: LeadCandidatePayload,
      target: { product: string; roles: readonly string[] },
    ) => Promise<{ kind: string } | null>,
  ) {}

  state() {
    return {
      ...(this.#runner?.state() ?? { status: 'idle', uniqueCandidateCount: 0 }),
      userControlled: this.#userControlled,
    }
  }

  activePlan(): SearchPlan | undefined {
    return this.#plan
  }

  start(plan: SearchPlan): void {
    if (this.#run) throw new Error('COLLECTION_ALREADY_RUNNING')
    this.#plan = plan
    this.#userControlled = false
    const task = this.tasks.get(plan.id)
    if (!task) throw new Error('TASK_NOT_FOUND')
    if (task.status === 'ready') this.tasks.transition(plan.id, 'queued')
    if (this.tasks.get(plan.id)?.status === 'queued') this.tasks.transition(plan.id, 'running')
    this.#runner = new SurfaceRunner(this.browser, createSurfaceRegistry(), {
      onCandidates: (values) => this.persistCandidates(plan, values),
    })
    this.#run = this.#runner.run(plan)
      .then(() => this.enrichCandidates(plan))
      .then(() => this.finishFromRunner())
      .catch((error) => this.fail(error))
      .finally(() => { this.#run = undefined })
  }

  pause(): void {
    this.browser.abortActive()
    this.#runner?.pause()
    if (this.#plan && this.tasks.get(this.#plan.id)?.status === 'running') {
      this.tasks.transition(this.#plan.id, 'paused', { checkpoint: this.checkpoint() })
    }
  }

  resume(): void {
    if (!this.#plan) return
    const task = this.tasks.get(this.#plan.id)
    if (task?.status === 'paused') this.tasks.transition(this.#plan.id, 'running')
    this.restartIfStopped()
  }

  takeOver(): void {
    if (!this.#plan) return
    this.browser.abortActive()
    this.#runner?.pause()
    const status = this.tasks.get(this.#plan.id)?.status
    if (status === 'running') this.tasks.transition(this.#plan.id, 'needs_user', { checkpoint: this.checkpoint() })
    if (this.tasks.get(this.#plan.id)?.status === 'needs_user') this.tasks.transition(this.#plan.id, 'user_controlled')
    this.#userControlled = true
    this.browser.focus()
  }

  returnControl(): void {
    if (!this.#plan || !this.#userControlled) return
    if (this.tasks.get(this.#plan.id)?.status === 'user_controlled') {
      this.tasks.transition(this.#plan.id, 'running')
    }
    this.#userControlled = false
    this.restartIfStopped()
  }

  private restartIfStopped(): void {
    if (!this.#plan || this.#run) return
    const plan = this.#plan
    this.#runner = new SurfaceRunner(this.browser, createSurfaceRegistry(), {
      onCandidates: (values) => this.persistCandidates(plan, values),
    })
    this.#run = this.#runner.run(plan)
      .then(() => this.enrichCandidates(plan))
      .then(() => this.finishFromRunner())
      .catch((error) => this.fail(error))
      .finally(() => { this.#run = undefined })
  }

  private finishFromRunner(): void {
    if (!this.#plan) return
    const runner = this.#runner?.state()
    const task = this.tasks.get(this.#plan.id)
    if (!task || task.status !== 'running') return
    if (runner?.status === 'needs_user') {
      this.tasks.transition(task.id, 'needs_user', {
        checkpoint: this.checkpoint(),
        ...(runner.reason ? { error: runner.reason } : {}),
      })
      return
    }
    this.tasks.transition(task.id, 'completed', { checkpoint: this.checkpoint() })
    this.telemetry?.record('collection_completed', {
      taskStatus: 'completed',
      ...(this.#plan.tasks[0] ? { channel: this.#plan.tasks[0].surface } : {}),
      candidateCount: this.candidates.listByTask(task.id).length,
    })
  }

  private fail(error: unknown): void {
    if (!this.#plan) return
    const task = this.tasks.get(this.#plan.id)
    if (task?.status === 'running' || task?.status === 'queued') {
      this.tasks.transition(task.id, 'failed', {
        error: error instanceof Error ? error.message : 'COLLECTION_FAILED',
        checkpoint: this.checkpoint(),
      })
      this.telemetry?.record('collection_failed', { taskStatus: 'failed', errorCode: 'COLLECTION_FAILED' })
    }
  }

  private checkpoint() {
    const state = this.#runner?.state()
    return {
      activeSearchTaskId: state?.activeTaskId ?? null,
      url: this.browser.state().url || null,
      collectedCount: state?.uniqueCandidateCount ?? 0,
      navigationCount: 0,
      noNewResultIterations: 0,
      adapterState: {},
    }
  }

  private async persistCandidates(plan: SearchPlan, values: readonly SourceCandidate[]): Promise<void> {
    for (const value of values.filter(isCompanyLikeResult)) {
      const incoming = candidatePayload(plan, value)
      const existing = this.candidates.listByTask(plan.id)
      const duplicate = existing.find(({ candidate }) => decideDuplicate(candidate, incoming).kind === 'auto_merge')
      const possible = existing.find(({ candidate }) => decideDuplicate(candidate, incoming).kind === 'possible_duplicate')
      this.candidates.upsertSourceCandidate(plan.id, duplicate ? mergeCandidates(duplicate.candidate, incoming) : incoming)
      if (!duplicate && possible) {
        this.candidates.saveDuplicateDecision(
          plan.id,
          [possible.candidate.candidateId, incoming.candidateId],
          'possible_duplicate',
        )
      }
    }
  }

  private async enrichCandidates(plan: SearchPlan): Promise<void> {
    if (this.#runner?.state().status !== 'completed') return
    const enricher = new SiteEnricher(this.browser)
    // 目标国家给电话解析兜底：官网是 .com 时推不出 ccTLD，用它解析国内写法。
    const regionHint = regionFromCountryName(
      plan.location.mode === 'global' ? undefined : plan.location.country,
    )
    const dropped = new Map<string, number>()
    for (const stored of this.candidates.listByTask(plan.id)) {
      if (this.tasks.get(plan.id)?.status !== 'running') return
      // 单个候选的增强失败（页面异常、数据超限等）不应让整个任务失败。
      try {
        const result = await enricher.enrich(stored.candidate, regionHint)
        let enriched = result.candidate
        // 可选的 AI 清洗（配置了 DeepSeek Key 时）：规范公司名、生成业务简介。
        if (this.aiClean) {
          try { enriched = await this.aiClean(enriched) } catch { /* AI 清洗失败不影响主流程 */ }
        }
        // 行业相关性判定放在富化与 AI 清洗之后：此时才有简介和证据可供判断。
        // 判定失败返回 null，按“无法判定”保留——宁可放过，不可错杀。
        if (this.judgeRelevance) {
          const verdict = await this.judgeRelevance(enriched, {
            product: plan.originalInput,
            roles: plan.companyRoles,
          }).catch(() => null)
          if (verdict && verdict.kind !== 'target') {
            this.candidates.remove(stored.candidate.candidateId)
            dropped.set(verdict.kind, (dropped.get(verdict.kind) ?? 0) + 1)
            continue
          }
        }
        this.candidates.replaceCandidate({
          ...enriched,
          sources: result.candidate.sources.map((source, index) => index === 0 ? {
            ...source,
            metadata: { ...source.metadata, websiteEnrichment: result.status },
          } : source),
        })
      } catch (error) {
        console.warn('[enrich] candidate failed', stored.candidate.candidateId, error instanceof Error ? error.message.slice(0, 200) : error)
      }
    }
    if (dropped.size > 0) {
      const summary = [...dropped].map(([kind, count]) => `${kind}=${count}`).join(' ')
      // 与存量清洗保持一致的可见性：丢弃了什么必须让用户看得到，不能静默。
      console.log(`[relevance] dropped ${[...dropped.values()].reduce((a, b) => a + b, 0)} off-target candidates (${summary})`)
    }

  }
}

export function mergeCandidates(left: LeadCandidatePayload, right: LeadCandidatePayload): LeadCandidatePayload {
  const contacts = [...left.contacts]
  for (const contact of right.contacts) {
    if (!contacts.some(({ kind, normalizedValue }) => kind === contact.kind && normalizedValue === contact.normalizedValue)) contacts.push(contact)
  }
  return {
    ...left,
    // 此前无条件保留首次采到的名字，导致 "About us" 这类占位名永远无法被后来更可靠的来源修正。
    displayName: betterDisplayName(left.displayName, [right.displayName]),
    primaryDomain: left.primaryDomain ?? right.primaryDomain,
    websiteUrl: left.websiteUrl ?? right.websiteUrl,
    contacts,
    externalIdentities: uniqueBy([...left.externalIdentities, ...right.externalIdentities], (item) => `${item.provider}:${item.externalId}`),
    sources: uniqueBy([...left.sources, ...right.sources], ({ sourceId }) => sourceId),
    evidence: [...left.evidence, ...right.evidence].slice(-200),
    confidence: Math.max(left.confidence, right.confidence),
  }
}

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...new Map(values.map((value) => [key(value), value])).values()]
}

function candidatePayload(plan: SearchPlan, candidate: SourceCandidate): LeadCandidatePayload {
  const candidateId = deterministicUuid(candidate.websiteUrl ?? candidate.externalId ?? candidate.name)
  // source_id 是全局主键，必须把 candidateId 混入哈希——
  // 否则同名门店或同一官网页面会在不同候选之间撞 UNIQUE 约束。
  const sourceId = deterministicUuid(`${candidateId}:${candidate.provenance.surface}:${candidate.provenance.sourceUrl}`)
  const roles = plan.companyRoles.includes('all')
    ? ['possible_end_user' as const]
    : plan.companyRoles.filter((role) => role !== 'all')
  const domain = realWebsiteDomain(candidate.websiteUrl)
  return {
    candidateId,
    displayName: candidate.name,
    companyRoles: roles.length > 0 ? roles : ['possible_end_user'],
    ...(domain ? { primaryDomain: domain } : {}),
    ...(candidate.websiteUrl ? { websiteUrl: candidate.websiteUrl } : {}),
    ...(candidate.coordinates ? {
      latitude: candidate.coordinates.latitude,
      longitude: candidate.coordinates.longitude,
    } : {}),
    contacts: [],
    externalIdentities: candidate.externalId && (candidate.provenance.surface === 'google_maps' || candidate.provenance.surface === 'bing_maps')
      ? [{ provider: candidate.provenance.surface, externalId: candidate.externalId }]
      : [],
    sources: [{
      sourceId,
      provider: candidate.provenance.surface,
      sourceUrl: candidate.provenance.sourceUrl,
      query: candidate.provenance.query,
      pageTitle: candidate.provenance.sourceTitle,
      collectedAt: candidate.provenance.collectedAt,
      metadata: {
        ...(candidate.provenance.center ? { center: candidate.provenance.center } : {}),
        ...(candidate.provenance.radiusKm === undefined ? {} : { radiusKm: candidate.provenance.radiusKm }),
        ...(candidate.provenance.distanceKm === undefined ? {} : { distanceKm: candidate.provenance.distanceKm }),
        ...(candidate.provenance.distanceStatus ? { distanceStatus: candidate.provenance.distanceStatus } : {}),
        ...(candidate.provenance.imageAssetIds ? {
          imageAssetIds: candidate.provenance.imageAssetIds,
          imageUploadIds: candidate.provenance.imageAssetIds.flatMap((localAssetId) => {
            const image = plan.images.find((item) => item.localAssetId === localAssetId)
            return image ? [image.uploadId] : []
          }),
        } : {}),
      },
    }],
    evidence: [{
      field: 'displayName',
      value: candidate.name,
      sourceUrl: candidate.provenance.sourceUrl,
      pageTitle: candidate.provenance.sourceTitle,
      collectedAt: candidate.provenance.collectedAt,
      method: candidate.provenance.surface.includes('maps') ? 'map_field' : 'search_snippet',
      excerpt: candidate.name,
    }],
    confidence: 0.55,
  }
}

function deterministicUuid(value: string): string {
  const hex = createHash('sha256').update(value).digest('hex').slice(0, 32).split('')
  hex[12] = '4'
  hex[16] = ['8', '9', 'a', 'b'][Number.parseInt(hex[16]!, 16) % 4]!
  return `${hex.slice(0, 8).join('')}-${hex.slice(8, 12).join('')}-${hex.slice(12, 16).join('')}-${hex.slice(16, 20).join('')}-${hex.slice(20).join('')}`
}

// 搜索结果里混着社媒主页、维基条目、B2B 目录和“Top 14 厂商”这类榜单页——它们讲的是公司，
// 本身不是公司。此前排除名单只作用在“要不要当官网去爬”，收候选这一步毫无过滤，
// 于是 au.linkedin.com、ensun.io 这些照样占着候选名额。
function isCompanyLikeResult(candidate: SourceCandidate): boolean {
  // 地图商家的 websiteUrl 是 google.com/maps/place/…，真实官网要等详情面板读出来。
  // 排除名单含 google.*，若不豁免会把所有地图候选全部误杀。
  if (candidate.websiteUrl && /\/maps\/place\//iu.test(candidate.websiteUrl)) return true
  if (candidate.websiteUrl && isExcludedHost(candidate.websiteUrl)) return false
  // 搜索引擎结果页顶部的类型标签（Web / News / Maps / Images / Videos / Forums /
  // Shopping / AI Mode）会被整排采成“企业”。它们的共同特征是：名字是占位词，且没有官网。
  // 名字是占位词但**有**官网的情况要保留——那是真企业，只是链接文字写着 "Website"，
  // 名字会在爬完官网后被更可靠的来源修正。
  if (!candidate.websiteUrl && looksLikeGarbageName(candidate.name)) return false
  return !looksLikeListicle(candidate.name)
}

// 地图候选的 websiteUrl 是 Google/Bing 地图详情页，不是企业官网。
// 若把它算成 primaryDomain（google.com），所有地图候选会因“同域名”被整单合并成一条。
function realWebsiteDomain(value: string | undefined): string | undefined {
  if (!value || /\/maps\/place\//iu.test(value)) return undefined
  const domain = safeDomain(value)
  if (!domain) return undefined
  const host = domain.toLowerCase()
  // 搜索引擎自有域名（含子域）不是企业官网。
  if (host === 'google.com' || host.endsWith('.google.com') || host === 'bing.com' || host.endsWith('.bing.com')) return undefined
  return domain
}

function safeDomain(value: string): string | undefined {
  try {
    return new URL(value).hostname.replace(/^www\./iu, '').toLowerCase()
  } catch {
    return undefined
  }
}
