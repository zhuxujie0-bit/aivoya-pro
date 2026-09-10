import { createHash, randomUUID } from 'node:crypto'
import type { LeadCandidatePayload, SearchPlan, TaskDraft } from '@aivoya/contracts'
import type { CollectionTask } from '../../shared/models.js'
import type { BrowserHost } from './browser-host.js'
import type { CandidateRepository } from '../storage/candidate-repository.js'
import type { TaskRepository } from '../storage/task-repository.js'
import { createSurfaceRegistry } from '../surfaces/surface-registry.js'
import { SurfaceRunner } from '../surfaces/surface-runner.js'
import { betterDisplayName, looksLikeGarbageName } from '../extraction/company-name.js'
import { regionFromCountryName, sanitizePhone } from '../extraction/contact-extractor.js'
import { isExcludedHost, looksLikeListicle } from '../extraction/official-site-ranker.js'
import type { SourceCandidate } from '../surfaces/surface-adapter.js'
import { SiteEnricher } from '../extraction/site-enricher.js'
import { frontageMentionsProduct, hasEvidenceToExclude } from '../extraction/industry-relevance.js'
import { preferRealWebsite } from '../extraction/maps-listing.js'
import { classifyFailure } from './failure-class.js'
import { websiteFromName } from '../extraction/website-from-name.js'
import type { SiteEnrichmentResult } from '../extraction/site-enricher.js'
import { decideDuplicate } from '../extraction/deduplicator.js'
import type { DesktopTelemetry } from '../telemetry.js'
import { isOpaqueGoogleRedirect } from './google-redirect-resolver.js'

interface CollectionRunner {
  run(plan: SearchPlan, options?: { readonly skipTaskIds?: readonly string[] }): Promise<void>
  state(): ReturnType<SurfaceRunner['state']>
  pause(): void
  cancel(): void
}

interface CollectionEnricher {
  enrich(candidate: LeadCandidatePayload, regionHint?: ReturnType<typeof regionFromCountryName>): Promise<SiteEnrichmentResult>
}

export interface CollectionOrchestratorDependencies {
  readonly createRunner?: (options: {
    readonly onCandidates: (values: readonly SourceCandidate[]) => Promise<void>
    readonly persistedCount: () => number
  }) => CollectionRunner
  readonly createEnricher?: (browser: BrowserHost) => CollectionEnricher
  readonly resolveSearchRedirect?: (value: string) => Promise<string | undefined>
  /**
   * 当前登录账号，只用于「从队列里挑下一个任务」这类枚举。挑不到就返回 ''，
   * 对应空队列——绝不能抛异常：未登录启动是被 recovery.spec.ts 锁定的契约，
   * 而 restoreQueue() 就在启动路径上。
   * 正在跑的那一轮采集不读它，改用 adoptTask 时绑定的 #ownerUserId。
   */
  readonly currentOwner?: () => string
  /** 落盘候选的发现缩略图；失败自行吞掉，不向采集回传错误。 */
  readonly saveThumbnail?: (candidateId: string, imageUrl: string) => Promise<string | undefined>
  /**
   * 富化浏览器池。串行富化是整轮采集的主要耗时——每家要打开官网、等渲染、抽联系方式，
   * 20 家就是几分钟。不给就退化成单浏览器串行（既有测试与旧调用走这条）。
   */
  readonly enrichmentBrowsers?: readonly BrowserHost[]
  /**
   * 现有检索式跑完仍凑不够有效线索时，把「已试过的检索式 + 已找到的域名 + 缺口」交给模型，
   * 再生成一批新角度的英文检索式（补齐并提质）。不给就只靠地图扩半径（既有测试 / 未接线时）。
   */
  readonly expandQueries?: (input: {
    readonly plan: SearchPlan
    readonly triedQueries: readonly string[]
    readonly foundDomains: readonly string[]
    readonly need: number
  }) => Promise<readonly string[]>
}


export interface CollectionQueueEntry {
  readonly taskId: string
  readonly position: number
}

export interface CollectionQueueSnapshot {
  readonly activePlanId?: string
  readonly queued: readonly CollectionQueueEntry[]
}

export interface CollectionEnqueueResult extends CollectionQueueSnapshot {
  readonly task: CollectionTask
  readonly disposition: 'active' | 'queued'
  readonly position?: number
}

// 取消后最多等富化 worker 让出浏览器多久。worker 已被 abort + 换代，
// 超时后继续推进队列是安全的——它们不会再写库，最坏只是暂时少几个并发槽位。
const WORKER_RELEASE_TIMEOUT_MS = 10_000
// 单个候选的富化上限。这是最后一道保险：worker 挂死意味着它占的浏览器槽位再也回不来，
// 攒够几次整个富化池就没了——界面上就是「已提取 1/2 家」卡死、上个任务的候选永远「抓取中」。
// 站内最多爬 6 个页面、每页导航 30 秒 + 重试，正常上限远低于这个数。
const CANDIDATE_ENRICH_TIMEOUT_MS = 4 * 60_000
// 富化过滤之后如果还差线索，最多再补几轮搜索。每轮都会换新地方找
// （地图扩半径、其它渠道翻更深的页），补不动就收尾，不能无限转。
const MAX_TOP_UP_ROUNDS = 3
// 地图每补一轮把搜索半径翻倍。同一片区域里符合条件的商家就那么多——
// 用户设 20 家而附近只有 8 家时，唯一的出路是把圈画大，而不是原地反复搜。
const RADIUS_EXPANSION_FACTOR = 2
// 契约上限（SearchPlan.location.radiusKm 最大 500）。扩到顶就不再扩。
const MAX_RADIUS_KM = 500

export class CollectionOrchestrator {
  #runner: CollectionRunner | undefined
  #plan: SearchPlan | undefined
  #run: Promise<void> | undefined
  #runGeneration = 0
  #restartRequested = false
  #userControlled = false
  // 本轮采集的丢弃计数。发现多少、入库多少、各因什么被丢——任务结束打一行汇总。
  // 静默丢弃是这个采集器最贵的一类 bug：真实跑出现过 21 条发现全灭，
  // 没有日志就分不清是规则误杀还是数据本身不行。
  #discovered = 0
  #drops = new Map<string, number>()
  // 用户显式跳过的检索任务（例如被 Google 验证码卡死的那一条）。
  // 「跳过」是靠重启 runner 实现的，这个集合连同 runner 已完成的任务一起传进去，
  // 否则重启会把前面跑过的检索式再跑一遍。
  #skippedTaskIds = new Set<string>()
  /**
   * 采集分两个阶段：searching（跑检索式/网格）→ enriching（逐个打开官网抓邮箱、
   * 社媒、电话）。富化往往比搜索还久，而 runner 在进入富化时状态已经是 completed，
   * 界面会显示「采集已结束」——实际还在干活。阶段必须独立于 runner 状态上报。
   */
  #phase: 'idle' | 'searching' | 'enriching' | 'done' = 'idle'
  #enrich: { done: number; total: number; current?: string } = { done: 0, total: 0 }
  // 搜索一发现候选就入队。单消费者保留了网站访问的节制，同时让搜索页和官网页
  // 在两个独立 WebContents 中并行，不会互相抢导航状态。
  #enrichmentQueue: string[] = []
  #enrichmentPending = new Set<string>()
  #rejectedCandidateIds = new Set<string>()
  // 每个 worker 独占富化池里的一个浏览器。串行富化是整轮采集的主要耗时，
  // 20 家就是几分钟；并发数由 enrichmentBrowsers 的池大小决定。
  #enrichmentWorkers = new Map<number, Promise<void>>()
  // 富化世代。取消/暂停/换任务时自增，worker 在每个 await 边界比对——
  // 只 abort 浏览器不够：worker 可能正卡在重试退避的 sleep 里，abort 对它没有任何作用。
  #enrichmentEpoch = 0
  #cancelled = false
  #paused = false
  #browserReady = false
  #backgroundMode = false
  // 收尾前的富化补扫次数。队列有多个静默出口（候选被改了 task_id、换任务时被清空、
  // 暂停时提前返回），任何一个都会让候选停在「采到了但没有任何联系方式」。
  // 与其逐个堵，不如收尾前核对一遍并把漏掉的重新入队；计数是为了不陷入死循环。
  #enrichmentSweeps = 0
  // 富化过滤后补搜索的轮数。与 #enrichmentSweeps 不同：那个只是重新富化已有候选，
  // 这个是回到搜索去找新的。用户设 20 家、过滤后剩 8 家时补的就是这 12 家的缺口。
  #topUpRounds = 0
  // 上一轮补采开始时已确认可用的条数，用来判断补采是否还在产出。
  #topUpBaseline = 0
  // 本轮采集归属的账号，在 adoptTask 时从任务行绑定一次。
  // 候选 id 是内容哈希（见 candidatePayload），不混入归属的话两个账号采到同一家公司
  // 会算出同一个主键，后采的那次会经 ON CONFLICT 把先采的那条整行搬走并覆盖。
  #ownerUserId = ''

  constructor(
    private readonly browser: BrowserHost,
    private readonly enrichmentBrowser: BrowserHost,
    private readonly tasks: TaskRepository,
    private readonly candidates: CandidateRepository,
    private readonly telemetry?: DesktopTelemetry,
    private readonly aiClean?: (candidate: LeadCandidatePayload, siteText?: string) => Promise<LeadCandidatePayload>,
    // 行业相关性判定：域名黑名单拦不住“是真公司但不是目标行业”的混入（如律所写行业报告）。
    private readonly judgeRelevance?: (
      candidate: LeadCandidatePayload,
      target: { product: string; roles: readonly string[] },
    ) => Promise<{ kind: string } | null>,
    private readonly dependencies: CollectionOrchestratorDependencies = {},
  ) {}

  state() {
    const queue = this.queueSnapshot()
    const activeTask = this.#plan ? this.tasks.get(this.#plan.id) : null
    const persistedStatus = activeTask?.status === 'paused' ? 'paused'
      : activeTask?.status === 'needs_user' ? 'needs_user'
      : activeTask?.status === 'completed' ? 'completed'
      : activeTask?.status === 'failed' ? 'failed'
      : 'idle'
    const runnerState = this.#runner?.state() ?? { status: persistedStatus, uniqueCandidateCount: 0 }
    const status = activeTask && ['paused', 'needs_user', 'completed', 'failed'].includes(activeTask.status)
      ? persistedStatus
      : runnerState.status
    return {
      ...runnerState,
      status,
      userControlled: this.#userControlled,
      cancelled: this.#cancelled,
      phase: this.#phase,
      enrich: this.#enrich,
      ...(queue.activePlanId ? { activePlanId: queue.activePlanId } : {}),
      queuedPlanIds: queue.queued.map(({ taskId }) => taskId),
    }
  }

  activePlan(): SearchPlan | undefined {
    return this.#plan
  }

  queueSnapshot(): CollectionQueueSnapshot {
    const queued = this.tasks.listQueued(this.currentOwner())
      .filter(({ id }) => id !== this.#plan?.id)
      .map(({ id }, index) => ({ taskId: id, position: index + 1 }))
    const active = this.#plan ? this.tasks.get(this.#plan.id) : null
    return {
      ...(active && !['completed', 'failed', 'cancelled'].includes(active.status)
        ? { activePlanId: active.id }
        : {}),
      queued,
    }
  }

  enqueuePlan(draft: TaskDraft, plan: SearchPlan): CollectionEnqueueResult {
    const task = this.tasks.savePlanAndEnqueue(plan.id, draft, plan, this.currentOwner())
    this.pumpQueue()
    const snapshot = this.queueSnapshot()
    const position = snapshot.queued.find((entry) => entry.taskId === plan.id)?.position
    return {
      task: this.tasks.get(plan.id) ?? task,
      ...snapshot,
      disposition: snapshot.activePlanId === plan.id ? 'active' : 'queued',
      ...(position === undefined ? {} : { position }),
    }
  }

  /** Compatibility path for older renderer builds: ready plans now join the same queue. */
  start(plan: SearchPlan): void {
    const task = this.tasks.get(plan.id)
    if (!task) throw new Error('TASK_NOT_FOUND')
    if (task.status === 'ready') this.tasks.enqueueExisting(plan.id)
    else if (task.status !== 'queued' && this.#plan?.id !== plan.id) {
      if (['completed', 'failed', 'cancelled'].includes(task.status)) throw new Error('TASK_TERMINAL')
    }
    this.pumpQueue()
    if (this.browser.state().attached) this.browserReady()
  }

  restoreQueue(): void {
    this.pumpQueue()
  }

  private currentOwner(): string {
    return this.dependencies.currentOwner?.() ?? ''
  }

  /**
   * 换账号（登出／登录成功）时脱离当前任务。
   *
   * 编排器是每个窗口一个的长生命周期单例，不跟着登录状态重建。不脱离的话，B 登录后
   * 窗口里会继续渲染 A 的实时 Google 搜索；更糟的是 ImageTransfer 通过 getActivePlan()
   * 仍拿得到 A 的计划，会把 A 的产品图传到 Google Lens 去。
   *
   * 用 pause 而不是 cancel：A 的任务只是没人看着了，不是被放弃，A 再登录时能接着跑。
   */
  detachForAccountSwitch(): void {
    this.pause()
    this.browser.abortActive()
    this.abortEnrichment()
    this.#runner = undefined
    this.#plan = undefined
    this.#ownerUserId = ''
    this.#enrichmentQueue = []
    this.#enrichmentPending.clear()
    this.#rejectedCandidateIds.clear()
    this.#restartRequested = false
    this.#userControlled = false
    this.#browserReady = false
    this.#phase = 'idle'
    this.#enrich = { done: 0, total: 0 }
  }

  browserReady(planId?: string): void {
    if (planId && planId !== this.#plan?.id) return
    this.#browserReady = true
    this.pumpQueue()
  }

  // 对话默认视图不渲染 BrowserPane，渲染层不会发可见 setBounds → #browserReady 永远是 false，
  // 排队任务永远起不来。这里把采集浏览器离屏挂到 1280x900(不可见)并标记就绪，让后台采集能跑；
  // 由 IPC 的入队路径调用（等价于过去渲染层可见 setBounds 触发的 browserReady）。
  // 已就绪(浏览器本就可见)则跳过，不打断可见流程。
  ensureBackgroundReady(): void {
    if (this.#browserReady) return
    this.browser.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    this.browserReady()
  }

  // 后台模式：对话式默认视图不渲染 BrowserPane，没有渲染层驱动浏览器就绪。开启后，
  // adoptTask 采纳新计划时自行离屏挂载并标记就绪，不再等渲染层重报 bounds，
  // 否则每个新采纳的排队任务都会卡在「排队中」。app 启动即开启；测试默认关闭以保留 ready 门控。
  setBackgroundMode(on: boolean): void {
    this.#backgroundMode = on
    if (on) this.ensureBackgroundReady()
  }

  cancelTask(taskId: string): CollectionQueueSnapshot {
    if (this.#plan?.id === taskId) this.cancel()
    else this.tasks.cancelQueued(taskId)
    this.pumpQueue()
    return this.queueSnapshot()
  }

  resumeTask(taskId: string): CollectionQueueSnapshot {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'paused') throw new Error('TASK_NOT_PAUSED')
    if (this.#plan && this.#plan.id !== taskId) {
      const active = this.tasks.get(this.#plan.id)
      if (active && !['completed', 'failed', 'cancelled'].includes(active.status)) {
        throw new Error('COLLECTION_ALREADY_ACTIVE')
      }
    }
    if (this.#plan?.id !== taskId) this.adoptTask(task)
    this.resume()
    return this.queueSnapshot()
  }

  pause(): void {
    if (!this.#plan || this.tasks.get(this.#plan.id)?.status !== 'running') return
    this.#paused = true
    this.browser.abortActive()
    this.abortEnrichmentNavigation()
    this.#runner?.pause()
    if (this.#plan && this.tasks.get(this.#plan.id)?.status === 'running') {
      this.tasks.transition(this.#plan.id, 'paused', { checkpoint: this.checkpoint() })
    }
  }

  resume(): void {
    if (!this.#plan) return
    const task = this.tasks.get(this.#plan.id)
    // needs_user 也要能直接继续：用户完全可以不点「接管浏览器」，
    // 直接在可见浏览器里把验证码过掉。此前只认 paused，那种情况下
    // returnControl 因为 #userControlled 为假而静默返回，任务就永远卡在 needs_user——
    // 界面上一个能让它继续的按钮都没有。
    if (task?.status === 'paused' || task?.status === 'needs_user') {
      this.tasks.transition(this.#plan.id, 'running')
    }
    this.#userControlled = false
    this.#paused = false
    this.startEnrichmentWorker()
    this.requestRestart()
  }

  takeOver(): void {
    if (!this.#plan) return
    const current = this.tasks.get(this.#plan.id)
    if (!current || !['running', 'needs_user'].includes(current.status)) return
    this.browser.abortActive()
    this.#runner?.pause()
    const status = this.tasks.get(this.#plan.id)?.status
    if (status === 'running') this.tasks.transition(this.#plan.id, 'needs_user', { checkpoint: this.checkpoint() })
    if (this.tasks.get(this.#plan.id)?.status === 'needs_user') this.tasks.transition(this.#plan.id, 'user_controlled')
    this.#userControlled = true
    this.browser.focus()
  }

  /**
   * 跳过当前这条检索任务，继续跑剩下的。
   *
   * 典型场景：Google 对某条检索式弹了验证码，用户不想去过验证，直接跳过。
   * SurfaceRunner 没有「从第 N 个任务继续」的能力，所以这里用「带跳过集合重启」
   * 来实现——已完成的任务由 runner 的 finishedTaskIds 提供，不会重跑。
   */
  skipActiveTask(): void {
    if (!this.#plan) return
    const state = this.#runner?.state()
    if (state?.activeTaskId) this.#skippedTaskIds.add(state.activeTaskId)
    this.browser.abortActive()
    const status = this.tasks.get(this.#plan.id)?.status
    // needs_user / user_controlled 都要先回到 running，重启才有意义。
    if (status === 'needs_user') this.tasks.transition(this.#plan.id, 'running')
    if (status === 'user_controlled') this.tasks.transition(this.#plan.id, 'running')
    this.#userControlled = false
    this.requestRestart()
  }

  /** 取消整个采集任务，进入终态。已入库的候选保留，用户仍然能在线索池里看到。 */
  cancel(): void {
    this.#cancelled = true
    this.#restartRequested = false
    this.#phase = 'done'
    this.#runner?.cancel()
    this.browser.abortActive()
    this.abortEnrichment()
    if (!this.#plan) return
    const status = this.tasks.get(this.#plan.id)?.status
    if (status && status !== 'completed' && status !== 'cancelled' && status !== 'failed') {
      this.logCollectionSummary(this.#plan.id)
      this.tasks.transition(this.#plan.id, 'cancelled', { checkpoint: this.checkpoint() })
    }
    this.#userControlled = false
    this.releaseCancelledRun()
  }

  /**
   * 取消后推进队列。
   *
   * 此前是 `if (!this.#run) this.pumpQueue()`——有 run 在飞就交给它的 finally 去推。
   * 但「任务卡在最后一个」恰恰意味着 waitForEnrichment 永远不会 resolve：finally 不
   * 触发，队列里的下一项就永远停在第 1 位不动。取消是用户明确的放弃，不该被一个挂死的
   * worker 绑架。这里直接放弃对旧 run 的所有权（它的 finally 会因为 #run 已换而空转），
   * 等 worker 让出浏览器后推进；等待有上限，超时也照推——worker 已 abort 且换了世代，
   * 不会再写库，最坏只是新任务暂时少用几个并发槽位。
   */
  private releaseCancelledRun(): void {
    const abandoned = this.#run
    this.#run = undefined
    if (abandoned) void abandoned.catch(() => { /* 旧代次的失败与新任务无关 */ })
    if (this.#enrichmentWorkers.size === 0) {
      this.pumpQueue()
      return
    }
    void Promise.race([
      Promise.allSettled([...this.#enrichmentWorkers.values()]),
      new Promise((resolve) => setTimeout(resolve, WORKER_RELEASE_TIMEOUT_MS)),
    ]).then(() => this.pumpQueue())
  }

  returnControl(): void {
    if (!this.#plan || !this.#userControlled) return
    if (this.tasks.get(this.#plan.id)?.status === 'user_controlled') {
      this.tasks.transition(this.#plan.id, 'running')
    }
    this.#userControlled = false
    this.requestRestart()
  }

  private adoptTask(task: CollectionTask): void {
    if (!task.plan) throw new Error('TASK_PLAN_REQUIRED')
    if (this.#plan?.id === task.id) return
    this.#plan = task.plan
    this.#ownerUserId = this.tasks.ownerOf(task.id)
    this.#runner = undefined
    this.#userControlled = task.status === 'user_controlled'
    this.#discovered = 0
    this.#drops.clear()
    this.#skippedTaskIds.clear()
    this.#enrichmentQueue = []
    this.#enrichmentPending.clear()
    this.#rejectedCandidateIds.clear()
    // 不清空 #enrichmentWorkers：槽位必须由 worker 自己的 finally 释放。
    // 清空等于让新任务立刻抢占一个旧 worker 仍在使用的浏览器——两个 worker
    // 同时驱动同一个 BrowserHost，抓到的页面会互相串。换世代让旧 worker 尽快退出。
    this.retireEnrichmentWorkers()
    this.#enrichmentSweeps = 0
    this.#topUpRounds = 0
    this.#topUpBaseline = 0
    this.#restartRequested = false
    this.#cancelled = false
    this.#paused = task.status === 'paused'
    this.#phase = task.status === 'queued' ? 'idle' : 'done'
    this.#enrich = { done: 0, total: 0 }
    // 新计划默认要等 renderer 挂载对应 BrowserPane 并重新上报 bounds；
    // 但后台模式（对话式默认视图无 BrowserPane）下自行离屏挂载并标记就绪，否则每个新采纳的
    // 排队任务都会卡在「排队中」。
    if (this.#backgroundMode) {
      this.browser.setBounds({ x: 0, y: 0, width: 0, height: 0 })
      this.#browserReady = true
    } else {
      this.#browserReady = false
    }
  }

  private pumpQueue(): void {
    if (this.#run) return
    let current = this.#plan ? this.tasks.get(this.#plan.id) : null
    const currentTerminal = current && ['completed', 'failed', 'cancelled'].includes(current.status)
    if (!current || currentTerminal) {
      const owner = this.currentOwner()
      const blocking = this.tasks.listBlocking(owner)[0]
      const next = blocking ?? this.tasks.listQueued(owner)[0]
      if (!next) return
      this.adoptTask(next)
      current = this.tasks.get(next.id)
    }
    if (!current) return
    if (['paused', 'needs_user', 'user_controlled'].includes(current.status)) return
    if (current.status === 'queued') {
      if (!this.#browserReady) return
      this.tasks.transition(current.id, 'running')
      this.#phase = 'searching'
      current = this.tasks.get(current.id)
    }
    if (current?.status === 'running' && this.#browserReady) this.launchRun()
  }

  /**
   * 旧 runner 在退出后还会等待后台富化；不能把 #run 是否已清空当作“能否恢复”的
   * 唯一信号。把意图记下来，旧代次 finally 负责启动下一代，避免快点继续时丢请求。
   */
  private requestRestart(): void {
    if (!this.#plan || this.#cancelled) return
    this.#restartRequested = true
    if (!this.#run) this.launchRequestedRestart()
  }

  private launchRequestedRestart(): void {
    if (!this.#restartRequested || !this.#plan || this.#run || this.#cancelled) return
    this.#restartRequested = false
    this.launchRun()
  }

  private launchRun(): void {
    if (!this.#plan || this.#run || this.#cancelled || !this.#browserReady) return
    this.#phase = 'searching'
    const plan = this.#plan
    for (const id of this.#runner?.state().finishedTaskIds ?? []) this.#skippedTaskIds.add(id)
    const runner = this.createRunner(plan)
    this.#runner = runner
    const generation = ++this.#runGeneration
    const run = runner.run(plan, { skipTaskIds: [...this.#skippedTaskIds] })
      .then(async () => {
        // 验证提示必须立即可见，但已经发现的候选仍要完成后台富化；在富化 settle 前
        // #run 保持占用，绝不能让下一项抢走隐藏 enrichment BrowserHost。
        if (runner.state().status === 'needs_user') this.markNeedsUser(generation, runner)
        await this.waitForEnrichment()
      })
      .then(() => this.finishFromRunner(generation, runner))
      .catch((error) => this.fail(error, generation))
    this.#run = run
    void run.finally(() => {
      if (this.#run !== run) return
      this.#run = undefined
      if (this.#restartRequested) this.launchRequestedRestart()
      else this.pumpQueue()
    })
  }

  private markNeedsUser(generation: number, runner: CollectionRunner): void {
    if (!this.#plan || generation !== this.#runGeneration || this.#restartRequested || this.#cancelled) return
    const task = this.tasks.get(this.#plan.id)
    const runnerState = runner.state()
    if (!task || task.status !== 'running' || runnerState.status !== 'needs_user') return
    this.tasks.transition(task.id, 'needs_user', {
      checkpoint: this.checkpoint(),
      ...(runnerState.reason ? { error: runnerState.reason } : {}),
    })
    if (this.#enrichmentWorkers.size > 0) this.#phase = 'enriching'
  }

  private async finishFromRunner(generation: number, runner: CollectionRunner): Promise<void> {
    if (!this.#plan) return
    // 一代已经被 pause/交还/skip 请求替换时，绝不能让它的 late completion 把新任务
    // 标记为 completed。只有当前代次、无待恢复请求、且未取消时才有资格收尾。
    if (generation !== this.#runGeneration || this.#restartRequested || this.#cancelled) return
    const runnerState = runner.state()
    const task = this.tasks.get(this.#plan.id)
    if (!task) return
    if (runnerState.status === 'needs_user') {
      if (task.status === 'running') this.markNeedsUser(generation, runner)
      this.#phase = 'done'
      this.logCollectionSummary(task.id)
      return
    }
    if (task.status !== 'running') return
    // 收尾前补扫：把从没富化过的候选重新入队。真实跑里出现过 18 家入库、
    // 其中 16 家一条富化记录都没有，而任务照样标成 completed——那些候选就此
    // 永远停在「有官网但没有邮箱/电话/社媒」。这里不追究是哪条静默出口漏的，
    // 直接按结果核对并补齐。
    if (this.#enrichmentSweeps < 2 && this.sweepUnenriched(task.id) > 0) {
      this.#enrichmentSweeps += 1
      this.#phase = 'enriching'
      this.requestRestart()
      return
    }
    // 富化把没有邮箱的过滤掉之后，这里才第一次知道真实缺口。
    // 此前直接标 completed：用户设 20 家、最后拿到 8 家，那 12 家的缺口没有任何人去补。
    if (this.#topUpRounds < MAX_TOP_UP_ROUNDS) {
      const target = this.#plan.targetCount
      const confirmed = this.confirmedUsableCount(this.#plan)
      // 上一轮扩了半径 / 加了新词却一条新的都没长出来，说明确实没有了，别再空转下去。
      const stalled = this.#topUpRounds > 0 && confirmed <= this.#topUpBaseline
      if (confirmed < target && !stalled && await this.topUpSearch(task.id, target - confirmed)) {
        this.#topUpBaseline = confirmed
        this.#topUpRounds += 1
        console.warn(`[collect] 有效线索 ${confirmed}/${target}，第 ${this.#topUpRounds} 轮补采`)
        // 已跑完的检索式要允许重跑：地图换了半径、其它渠道要继续往下翻。
        this.#skippedTaskIds.clear()
        this.#phase = 'searching'
        this.requestRestart()
        return
      }
    }
    this.#phase = 'done'
    this.logCollectionSummary(task.id)
    this.tasks.transition(task.id, 'completed', { checkpoint: this.checkpoint() })
    this.telemetry?.record('collection_completed', {
      taskStatus: 'completed',
      ...(this.#plan.tasks[0] ? { channel: this.#plan.tasks[0].surface } : {}),
      candidateCount: this.candidates.listByTask(task.id).length,
    })
  }

  /**
   * 补采前必须先换个地方找，否则重跑同样的检索式只会拿回同一批已去重的结果。
   *
   * 只有地图有得扩：同一片区域内符合条件的商家就那么多，用户设 20 家而附近只有 8 家时，
   * 唯一的出路是把圈画大。关键词/图片渠道不走这条路——它们靠翻页就能更深，
   * 而 usableCount 修好之后 runner 在单轮之内本来就不会提前收手了，再补一轮是白跑。
   *
   * 返回 false 表示没有可扩的余地，直接收尾。
   */
  private expandSearchScope(): boolean {
    if (!this.#plan) return false
    const usesMap = this.#plan.tasks.some(({ surface, enabled }) => enabled && surface === 'google_maps')
    if (!usesMap) return false
    const location = this.#plan.location
    if (location.mode !== 'radius') return false
    const radiusKm = Math.min(location.radiusKm * RADIUS_EXPANSION_FACTOR, MAX_RADIUS_KM)
    if (radiusKm <= location.radiusKm) return false
    console.warn(`[collect] 地图搜索半径 ${location.radiusKm}km → ${radiusKm}km`)
    this.#plan = { ...this.#plan, location: { ...location, radiusKm } }
    return true
  }

  /**
   * 补齐一轮：两条杠杆叠加——① 地图扩半径（同区域商家有限时唯一出路）；
   * ② 让模型基于「已试过的检索式 + 已找到的域名 + 缺口」生成一批新角度检索式，
   * 作为新任务追加进 plan（覆盖现有全部搜索渠道）。三种方式（关键词/地图/图片）都能补。
   * 返回是否真的扩出了新的搜索空间——没有就直接收尾，不空转。
   */
  private async topUpSearch(taskId: string, need: number): Promise<boolean> {
    if (!this.#plan) return false
    let grew = this.expandSearchScope()
    const expand = this.dependencies.expandQueries
    if (!expand) return grew
    const searchTasks = this.#plan.tasks.filter((entry) => entry.enabled)
    const surfaces = [...new Set(searchTasks.map((entry) => entry.surface))]
    const tried = [...new Set(this.#plan.tasks.map((entry) => entry.englishQuery).filter((value) => value.length > 0))]
    const foundDomains = [...new Set(this.candidates.listByTask(taskId)
      .map(({ candidate }) => candidate.primaryDomain)
      .filter((value): value is string => Boolean(value)))].slice(0, 40)
    try {
      const returned = await expand({ plan: this.#plan, triedQueries: tried, foundDomains, need })
      const triedLower = new Set(tried.map((value) => value.toLowerCase()))
      const fresh = [...new Set(returned.map((value) => value.trim()).filter(Boolean))]
        .filter((value) => !triedLower.has(value.toLowerCase()))
        .slice(0, Math.max(4, need * 2))
      if (fresh.length > 0 && surfaces.length > 0) {
        // 用现有同渠道任务做模板，只换 id/检索式，保证 SearchTask 其它字段（如图片素材）完整。
        const added = fresh.flatMap((query) => surfaces.map((surface) => {
          const template = searchTasks.find((entry) => entry.surface === surface)!
          return { ...template, id: randomUUID(), englishQuery: query, status: 'draft' as const, enabled: true }
        }))
        this.#plan = { ...this.#plan, tasks: [...this.#plan.tasks, ...added] }
        console.warn(`[collect] 模型补充 ${fresh.length} 条新检索式 × ${surfaces.length} 渠道`)
        grew = true
      }
    } catch (error) {
      console.warn('[collect] 检索式补充失败:', error instanceof Error ? error.message : error)
    }
    return grew
  }

  private fail(error: unknown, generation?: number): void {
    if (!this.#plan) return
    if ((generation !== undefined && generation !== this.#runGeneration) || this.#restartRequested || this.#cancelled) return
    const task = this.tasks.get(this.#plan.id)
    if (task?.status === 'running' || task?.status === 'queued') {
      this.tasks.transition(task.id, 'failed', {
        error: error instanceof Error ? error.message : 'COLLECTION_FAILED',
        checkpoint: this.checkpoint(),
      })
      // 带类别而不是通用码：看一眼就知道该查数据库、查网络还是查验证码。
      // 原始错误只留在 last_error（含 URL 和企业名，不进遥测）。
      const failureClass = classifyFailure(error)
      console.warn(`[collect] 任务失败 class=${failureClass} task=${task.id}`)
      this.telemetry?.record('collection_failed', { taskStatus: 'failed', errorCode: `COLLECTION_FAILED:${failureClass}` })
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
    const resolvedValues = await Promise.all(values.map((value) => this.resolveCandidateRedirect(value)))
    for (const value of resolvedValues) {
      this.#discovered += 1
      const dropReason = companyLikeDropReason(value)
      if (dropReason) {
        this.recordDrop(dropReason)
        console.warn(`[persist] dropped "${value.name.slice(0, 60)}" reason=${dropReason} url=${value.websiteUrl?.slice(0, 140) ?? '-'}`)
        continue
      }
      const incoming = candidatePayload(plan, value, this.#ownerUserId)
      if (this.#rejectedCandidateIds.has(incoming.candidateId)) continue
      const existing = this.candidates.listByTask(plan.id)
      const duplicate = existing.find(({ candidate }) => decideDuplicate(candidate, incoming).kind === 'auto_merge')
      const possible = existing.find(({ candidate }) => decideDuplicate(candidate, incoming).kind === 'possible_duplicate')
      const stored = this.candidates.upsertSourceCandidate(plan.id, duplicate ? mergeCandidates(duplicate.candidate, incoming) : incoming)
      if (!duplicate && possible) {
        this.candidates.saveDuplicateDecision(
          plan.id,
          [possible.candidate.candidateId, incoming.candidateId],
          'possible_duplicate',
        )
      }
      this.enqueueForEnrichment(stored.candidate.candidateId)
      // 以图搜客户命中的产品图：趁 URL 还没被 Google 轮换掉，立刻把字节抓下来落盘。
      // 不 await——配图抓不到只是没有图，绝不能拖慢或中断采集。
      const discoveredImage = stored.candidate.sources[0]?.metadata?.imageUrl
      if (typeof discoveredImage === 'string' && this.dependencies.saveThumbnail) {
        void this.dependencies.saveThumbnail(stored.candidate.candidateId, discoveredImage)
      }
    }
  }

  private async resolveCandidateRedirect(candidate: SourceCandidate): Promise<SourceCandidate> {
    if (!candidate.websiteUrl || !isOpaqueGoogleRedirect(candidate.websiteUrl)) return candidate
    const opaqueUrl = candidate.websiteUrl
    const resolver = this.dependencies.resolveSearchRedirect
      ?? ((value: string) => this.enrichmentBrowser.resolveSearchRedirect(value))
    const destination = await resolver(opaqueUrl)
    const { websiteUrl: _websiteUrl, externalId, ...rest } = candidate
    void _websiteUrl
    if (!destination) {
      // 拆不出跳转壳时，最后一搏：候选名本身若是裸域名（flowtron.com、mosqil.com…）
      // 就直接当官网用。Google 图片搜索改了 /goto 编码后整批会走到这里，而其中很大
      // 一部分的名字就是域名——救回来总比整条丢掉强。名字不是域名的仍按失败处理。
      const fromName = websiteFromName(candidate.name)
      if (fromName) {
        return {
          ...rest,
          websiteUrl: fromName,
          externalId: externalId && externalId !== opaqueUrl ? externalId : fromName,
        }
      }
      return {
        ...rest,
        ...(externalId && externalId !== opaqueUrl ? { externalId } : {}),
        unwrapFailed: true,
      }
    }
    return {
      ...rest,
      websiteUrl: destination,
      externalId: externalId && externalId !== opaqueUrl ? externalId : destination,
    }
  }

  private enqueueForEnrichment(candidateId: string): void {
    if (this.#rejectedCandidateIds.has(candidateId) || this.#enrichmentPending.has(candidateId)) return
    const stored = this.candidates.get(candidateId)
    const alreadyEnriched = stored?.candidate.sources.some(({ metadata }) =>
      metadata?.websiteEnrichment === 'completed'
      || metadata?.websiteEnrichment === 'no_site',
    )
    if (alreadyEnriched) return
    this.#enrichmentPending.add(candidateId)
    this.#enrichmentQueue.push(candidateId)
    this.#enrich = { ...this.#enrich, total: this.#enrich.total + 1 }
    this.startEnrichmentWorker()
  }

  /** 富化浏览器池。注意不是单个 host——并发富化后这里有 5~10 个。 */
  private get enrichmentPool(): readonly BrowserHost[] {
    return this.dependencies.enrichmentBrowsers ?? [this.enrichmentBrowser]
  }

  /**
   * 停掉所有在跑的富化。
   *
   * 此前这里只 abort 了 this.enrichmentBrowser 一个 host，而 worker 跑在整个池上——
   * 用户点取消，池里其余 4~9 个 worker 完全不受影响，继续占着浏览器抓下去。
   * 自增世代号是第二道闸：abortActive 只能打断导航，打断不了退避 sleep。
   */
  private abortEnrichment(): void {
    this.retireEnrichmentWorkers()
    this.abortEnrichmentNavigation()
  }

  /**
   * 只打断正在进行的页面加载，不换世代。**暂停用这个。**
   *
   * 暂停不是放弃：同一批 worker 恢复后要接着干，手上那条候选也要重新入队。
   * 此前暂停走的是 abortEnrichment（会换世代），于是 worker 跑完手上那条时，
   * #paused 已被「继续」置回 false，不进重入队分支，却被世代判定直接 return——
   * finally 顺手把它从 pending 里删掉，这条候选再也没人处理，界面上永远停在「抓取中」。
   */
  private abortEnrichmentNavigation(): void {
    for (const host of this.enrichmentPool) host.abortActive()
  }

  /** 让旧 worker 在下一个 await 边界退出。取消/换任务用这个，暂停不用。 */
  private retireEnrichmentWorkers(): void {
    this.#enrichmentEpoch += 1
  }

  private startEnrichmentWorker(): void {
    if (!this.#plan || this.#paused || this.#cancelled) return
    const plan = this.#plan
    // 队列里有几条就拉几个 worker，上限是池大小——只有一条待处理时没必要占满整个池。
    const pool = this.enrichmentPool
    const wanted = Math.min(pool.length, this.#enrichmentQueue.length)
    for (let slot = 0; slot < wanted; slot += 1) {
      if (this.#enrichmentWorkers.has(slot)) continue
      const worker = this.consumeEnrichmentQueue(plan, pool[slot]!)
        .finally(() => {
          this.#enrichmentWorkers.delete(slot)
          // 槽位刚空出来而队列还有货：立刻补位。
          if (this.#enrichmentQueue.length > 0) this.startEnrichmentWorker()
        })
      this.#enrichmentWorkers.set(slot, worker)
    }
  }

  private async waitForEnrichment(): Promise<void> {
    while (this.#enrichmentWorkers.size > 0) await Promise.all([...this.#enrichmentWorkers.values()])
    if (this.#enrichmentQueue.length > 0 && !this.#paused && !this.#cancelled) {
      this.startEnrichmentWorker()
      await this.waitForEnrichment()
    }
  }

  private async consumeEnrichmentQueue(plan: SearchPlan, browser: BrowserHost): Promise<void> {
    const enricher = this.dependencies.createEnricher?.(browser) ?? new SiteEnricher(browser)
    // 目标国家给电话解析兜底：官网是 .com 时推不出 ccTLD，用它解析国内写法。
    const regionHint = regionFromCountryName(
      plan.location.mode === 'global' ? undefined : plan.location.country,
    )
    const epoch = this.#enrichmentEpoch
    const abandoned = () => this.#paused || this.#cancelled || epoch !== this.#enrichmentEpoch
    while (this.#enrichmentQueue.length > 0) {
      if (abandoned()) return
      // 够目标就立即收手：有效线索(有邮箱)已达 target，不再富化剩余候选。
      // 这是把速度拉回来的关键——此前会把收割/补采来的几百个站全部富化完才停。
      if (this.confirmedUsableCount(plan) >= plan.targetCount) {
        this.#enrichmentQueue = []
        return
      }
      const candidateId = this.#enrichmentQueue.shift()!
      const stored = this.candidates.get(candidateId)
      if (!stored || stored.taskId !== plan.id) {
        this.#enrichmentPending.delete(candidateId)
        this.#enrich = {
          done: this.#enrich.done + 1,
          total: this.#enrich.total,
        }
        continue
      }
      if (['completed', 'needs_user'].includes(this.#runner?.state().status ?? '')) this.#phase = 'enriching'
      this.#enrich = {
        done: this.#enrich.done,
        total: this.#enrich.total,
        current: stored.candidate.displayName.slice(0, 40),
      }
      // 单个候选的增强失败（页面异常、数据超限等）不应让整个任务失败。
      let retryAfterPause = false
      // 被相关性判定排除的候选**也已经富化过了**，富化状态照样要写进去。
      // 此前这里直接 continue，导致它们身上没有 websiteEnrichment，
      // 收尾补扫把它们当成「从没富化」反复捞，而 enqueueForEnrichment 又因为
      // 它们在 #rejectedCandidateIds 里直接返回——两轮补扫捞到的都是同一批 38 家。
      let excludedByRelevance = false
      try {
        // 无论 enricher 内部发生什么，这一步都必须返回——slot 的归还依赖它。
        const result = await withDeadline(
          enricher.enrich(stored.candidate, regionHint),
          CANDIDATE_ENRICH_TIMEOUT_MS,
          () => ({ candidate: stored.candidate, status: 'timed_out' as const }),
        )
        // pause 会 stop 当前 WebContents；不要把由此得到的 failed/no_site 当作一次完成，
        // 恢复时从同一候选继续。取消则是明确的完全停止，不再重入队。
        // 这两条必须排在世代判定前面：暂停也会换世代，若先判世代就会跳过重入队。
        if (this.#paused) {
          retryAfterPause = true
          return
        }
        if (this.#cancelled) return
        // 换任务发生在这次 enrich 期间：这条结果属于上一轮，不能再写库，
        // 更不能让 worker 继续循环去抢下一条——新任务可能已经在用同一个 host 了。
        if (epoch !== this.#enrichmentEpoch) return
        // 没找到官网的候选会留在库里但几乎没有联系方式——不算丢弃，但要计入汇总，
        // 否则用户只看到“采到 30 家却一个邮箱都没有”，无从判断卡在哪一环。
        if (result.status === 'no_site') this.recordDrop('no_official_site')
        let enriched = result.candidate
        // 可选的 AI 清洗（配置了 DeepSeek Key 时）：规范公司名、生成业务简介。
        // 把富化抓到的官网首页正文一起给它，简介才能说清「做什么、卖给谁」。
        if (this.aiClean) {
          try { enriched = await this.aiClean(enriched, result.siteText) } catch { /* AI 清洗失败不影响主流程 */ }
          if (epoch !== this.#enrichmentEpoch) return
        }
        // 行业相关性判定放在富化与 AI 清洗之后：此时才有简介和证据可供判断。
        // 判定失败返回 null，按“无法判定”保留——宁可放过，不可错杀。
        //
        // 但「此时有简介和证据」只是理想情况：实测 730 条候选里 669 条根本没有简介。
        // 证据不足时模型只能凭一个商品标题猜，猜错的方向就是把真实客户判掉
        // （tristar.eu 的页面路径写着 /insect-killers/，照样被判 unrelated_industry）。
        // 排除必须由证据支撑，拿不出证据就别做这个决定。
        if (this.judgeRelevance && hasEvidenceToExclude(enriched)) {
          const verdict = await this.judgeRelevance(enriched, {
            product: plan.originalInput,
            roles: plan.companyRoles,
          }).catch(() => null)
          if (epoch !== this.#enrichmentEpoch) return
          // unrelated_industry 的定义是「主营明显属于另一个产业」。企业自己的门面上
          // 就写着目标产品时，这个判定不可能成立——mosquitosquad.com（官网标题
          // "Mosquito and Tick Outdoor Pest Control Services"）就是这么被误杀的。
          // 只推翻这一类；directory / media_or_research 不受影响。
          const contradicted = verdict?.kind === 'unrelated_industry'
            && frontageMentionsProduct(enriched, plan.originalInput)
          if (contradicted) {
            console.warn(`[enrich] 保留 "${enriched.displayName.slice(0, 60)}"：门面写着「${plan.originalInput}」，不采信 unrelated_industry`)
          }
          if (verdict && verdict.kind !== 'target' && !contradicted) {
            // 标记排除而不是删除。这条候选的官网已经被打开过、邮箱电话社媒都抓完了——
            // 为一次概率性判断把这些工作直接丢掉，用户看到的就是「一家带联系方式的公司
            // 出现了又消失」，而且误杀之后无从恢复（murphysnaturals.com 就被误判过）。
            // 复用去重合并已有的 excluded 机制：列表默认不显示，但可展开、可恢复。
            this.#rejectedCandidateIds.add(stored.candidate.candidateId)
            this.candidates.applyUserEdit(stored.candidate.candidateId, 'excluded', true)
            this.candidates.applyUserEdit(stored.candidate.candidateId, 'excludedReason', `relevance_${verdict.kind}`)
            this.recordDrop(`relevance_${verdict.kind}`)
            console.warn(`[enrich] excluded "${stored.candidate.displayName.slice(0, 60)}" reason=relevance_${verdict.kind} url=${stored.candidate.websiteUrl?.slice(0, 140) ?? '-'}`)
            excludedByRelevance = true
          }
        }
        // 富化期间搜索仍会持续发现同域的图片/来源并合并入仓储。不能拿开始富化时的
        // stale snapshot 直接 replace，否则后一张图片的 source、缩略图和证据会消失。
        // 重新读最新候选；若已被相关性规则等路径删除就尊重删除，不得“复活”。
        const latest = this.candidates.get(stored.candidate.candidateId)
        if (!latest || latest.taskId !== plan.id) continue
        // 排除的候选不再合并富化内容（用户看不到它），但必须留下富化状态，
        // 否则补扫会永远认为它没富化过。
        if (excludedByRelevance) {
          this.candidates.replaceCandidate({
            ...latest.candidate,
            sources: latest.candidate.sources.map((source) => ({
              ...source,
              metadata: { ...source.metadata, websiteEnrichment: result.status },
            })),
          })
          continue
        }
        // 没有邮箱 = 不可达，直接删。用户明确要求：无邮箱线索一律不留，
        // 包括富化失败/超时（官网暂不可达）的——宁可下次重搜再发现，也不在池子里留死数据。
        // 代价：一次网络抖动导致官网没打开的企业会被删掉，需重新搜索才能再找回。
        const hasEmail = enriched.contacts.some(({ kind }) => kind === 'email')
        if (!hasEmail) {
          this.candidates.remove(stored.candidate.candidateId)
          this.recordDrop(result.status === 'completed' ? 'no_email' : `no_email_${result.status}`)
          continue
        }
        const enrichedSourceIds = new Set(result.candidate.sources.map(({ sourceId }) => sourceId))
        const merged = mergeCandidates(latest.candidate, enriched)
        // mergeCandidates 会拿库里那条（搜索阶段的名字）当基准再判一次，
        // 而它的口径是「现有名字不算垃圾就别动」——等于把富化时依据官网做出的
        // 正确判断又推翻了。官网已经打开过，enriched.displayName 才是更可靠的那个。
        const visitedOfficialSite = result.candidate.sources.some(
          ({ provider }) => provider === 'official_website',
        )
        this.candidates.replaceCandidate({
          ...merged,
          ...(visitedOfficialSite ? { displayName: enriched.displayName } : {}),
          sources: merged.sources.map((source) => enrichedSourceIds.has(source.sourceId) ? {
            ...source,
            metadata: { ...source.metadata, websiteEnrichment: result.status },
          } : source),
        })
      } catch (error) {
        if (this.#paused) {
          retryAfterPause = true
          return
        }
        console.warn('[enrich] candidate failed', stored.candidate.candidateId, error instanceof Error ? error.message.slice(0, 200) : error)
      } finally {
        if (retryAfterPause) this.#enrichmentQueue.unshift(candidateId)
        else {
          this.#enrichmentPending.delete(candidateId)
          this.#enrich = { done: this.#enrich.done + 1, total: this.#enrich.total }
        }
      }
    }
  }

  /**
   * 有效线索数——「找 20 家」应当是 20 家能用的，而不是发现 20 家。
   *
   * 实测一轮：入库 12 条里只有 6 条有邮箱，用户要 20 家最后拿到 6 家可用。
   * 没有邮箱的线索发不了开发信，所以按邮箱计数，runner 会自动继续补。
   *
   * 地图不设例外：地图流程也是先从详情面板读出官网、再走同一条站内富化
   * （见 site-enricher 的 resolveMapsPlace），一样能拿到邮箱。
   */
  /**
   * 给 runner 的「还差多少」口径：已确认可用 + 尚未判定。
   *
   * 此前是「已确认可用」，再加一条 `rows.length >= targetCount * 4 就返回 targetCount`
   * 的封顶——那行是在**谎报完成**。runner 的停止条件是 collected() >= targetCount，
   * 一旦封顶生效它就同时跳出了网格循环和检索式循环。用户设 20 家、地图抓到 80 条原始候选、
   * 邮箱过滤砍掉七成、最后只剩 8 家，而搜索早在第一片网格就停了——既没扩范围也没换词。
   *
   * 改成乐观计数后语义变成「我们手上有或预计会有这么多」：富化落后于搜索时待定的算数，
   * 不至于为了凑 20 条把整片区域翻个底朝天；而富化一旦确认某条没邮箱，它就不再计入，
   * runner 自然会继续找下去。真正的失控防线是 runner 自己的时间/导航预算。
   */
  private usableCount(plan: SearchPlan): number {
    let optimistic = 0
    for (const { candidate } of this.candidates.listByTask(plan.id)) {
      if (this.#rejectedCandidateIds.has(candidate.candidateId)) continue
      if (candidate.contacts.some(({ kind }) => kind === 'email')) { optimistic += 1; continue }
      // 还没富化过：官网根本没打开过，此刻没有邮箱不代表最终没有。
      if (!hasEnrichmentStatus(candidate)) optimistic += 1
    }
    return optimistic
  }

  /** 已经富化判定过、确实可用的条数。收尾时用它决定还差多少。 */
  private confirmedUsableCount(plan: SearchPlan): number {
    return this.candidates.listByTask(plan.id).filter(({ candidate }) =>
      !this.#rejectedCandidateIds.has(candidate.candidateId)
      && candidate.contacts.some(({ kind }) => kind === 'email')).length
  }

  private recordDrop(reason: string): void {
    this.#drops.set(reason, (this.#drops.get(reason) ?? 0) + 1)
  }

  private createRunner(plan: SearchPlan): CollectionRunner {
    const options = {
      onCandidates: (values: readonly SourceCandidate[]) => this.persistCandidates(plan, values),
      persistedCount: () => this.usableCount(plan),
    }
    return this.dependencies.createRunner?.(options)
      ?? new SurfaceRunner(this.browser, createSurfaceRegistry(), options)
  }

  /** 任务结束时的一行账：发现多少、入库多少、各因什么被丢。 */
  /**
   * 把从没富化过的候选重新入队，返回补扫条数。
   *
   * 判定用「任何一个 source 上有 websiteEnrichment」——写入时只会打在富化器
   * 返回的那些 source 上，所以不能只看 sources[0]（我第一次排查就栽在这）。
   * 相关性判定已经删掉的候选不在库里，天然不会被补扫。
   */
  private sweepUnenriched(planId: string): number {
    const missing = this.candidates.listByTask(planId).filter(({ candidate }) =>
      // 已被相关性排除的不算漏富化——它们跑过富化，只是结果不采用。
      !this.#rejectedCandidateIds.has(candidate.candidateId)
      && !candidate.sources.some(({ metadata }) => typeof metadata?.websiteEnrichment === 'string'))
    if (missing.length === 0) return 0
    console.warn(`[enrich] 补扫 ${missing.length} 家未富化候选`)
    for (const { candidate } of missing) {
      // 清掉 pending 标记，否则 enqueueForEnrichment 会因为「已在队列中」直接返回。
      this.#enrichmentPending.delete(candidate.candidateId)
      this.enqueueForEnrichment(candidate.candidateId)
    }
    return missing.length
  }

  private logCollectionSummary(planId: string): void {
    const rows = this.candidates.listByTask(planId)
    const stored = rows.length
    // 富化是「采到 18 家却一个联系方式都没有」的唯一解释来源，必须逐次可查。
    // 这条链路上有多个静默出口（候选被别的任务改了 task_id、队列被换任务时清空、
    // 暂停时提前返回），此前一行日志都没有——排查时只能靠翻数据库猜。
    const enriched = rows.filter(({ candidate }) => candidate.sources.some(
      ({ metadata }) => typeof metadata?.websiteEnrichment === 'string',
    )).length
    const pending = this.#enrichmentQueue.length
    const runner = this.#runner?.state()
    const blocked = runner?.status === 'needs_user' ? ` 中断原因=${runner.reason ?? 'needs_user'}` : ''
    const drops = [...this.#drops].map(([reason, count]) => `${reason}=${count}`).join(' ') || '无'
    console.log(
      `[collect] 发现 ${this.#discovered} → 入库 ${stored} → 富化 ${enriched}/${stored}`
      + `${pending > 0 ? ` 队列剩余 ${pending}` : ''}${blocked}；丢弃：${drops}`,
    )
    if (enriched < stored) {
      console.warn(`[enrich] ${stored - enriched} 家候选未经富化就收尾——它们不会有邮箱/电话/社媒`)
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
    // 这些标量字段只在富化侧（right）产生：此前 mergeCandidates 只 `...left`、不合右侧，
    // 于是 aiClean 写进 right 的业务简介、以及富化解析出的法人名/地址等，一合并就被丢掉，
    // 落库永远是搜索阶段那条空简介。`left ?? right` 只在左侧缺失时补右侧，不改动已有值。
    legalName: left.legalName ?? right.legalName,
    description: left.description ?? right.description,
    address: left.address ?? right.address,
    country: left.country ?? right.country,
    region: left.region ?? right.region,
    city: left.city ?? right.city,
    // `left.websiteUrl ?? right.websiteUrl` 在地图渠道上是错的：库里那条是
    // Google 地图的商家详情页（非空），于是富化从地图面板解析出的真官网永远赢不了，
    // 用户点「打开官网」跳回 Google 地图。真官网优先于地图链接。
    websiteUrl: preferRealWebsite(left.websiteUrl, right.websiteUrl),
    contacts,
    externalIdentities: uniqueBy([...left.externalIdentities, ...right.externalIdentities], (item) => `${item.provider}:${item.externalId}`),
    sources: uniqueBy([...left.sources, ...right.sources], ({ sourceId }) => sourceId),
    evidence: [...left.evidence, ...right.evidence].slice(-200),
    confidence: Math.max(left.confidence, right.confidence),
  }
}

/** 这条候选是否已经走过富化（无论成功失败）。状态写在来源的 metadata 上。 */
function hasEnrichmentStatus(candidate: LeadCandidatePayload): boolean {
  return candidate.sources.some(({ metadata }) => metadata?.['websiteEnrichment'] !== undefined)
}

/**
 * 给一个 Promise 加硬性期限，超时用兜底值继续，绝不悬停。
 * 富化 worker 靠它保证一定会走到 finally 去归还浏览器槽位。
 */
async function withDeadline<T>(work: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      work,
      new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback()), ms) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 地图详情页链接永远让位给真正的企业官网。合并逻辑集中在 maps-listing.ts，两处共用。 */

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...new Map(values.map((value) => [key(value), value])).values()]
}

function candidatePayload(plan: SearchPlan, candidate: SourceCandidate, ownerUserId: string): LeadCandidatePayload {
  // 身份优先用地图的稳定地点 ID，其次才是官网。
  // 反过来会出事：连锁品牌（Orkin、Mosquito Joe…）各门店共用一个企业官网，
  // 按官网算哈希会让所有门店撞成同一个 candidateId 相互覆盖——
  // 界面上就表现为「采集了 18 家，列表里只有 14 家」。
  // 同域名的合并该发生在 decideDuplicate/mergeCandidates 那条路上（会并联系方式），
  // 以及导入前的 dedupeForImport（服务端 primary_domain 有唯一约束）。
  //
  // 必须混入归属：这是内容哈希不是随机 UUID，两个账号采到同一家公司会算出同一个主键，
  // 而 candidates 的写入是 ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id。
  // 不加盐的话后采的那次会把先采的那条整行搬到自己名下并覆盖 payload，
  // replaceRelations 再把对方的联系人/来源/证据删掉——A 的线索凭空消失。
  const candidateId = deterministicUuid(`${ownerUserId}:${candidate.externalId ?? candidate.websiteUrl ?? candidate.name}`)
  // source_id 是全局主键，必须把 candidateId 混入哈希——
  // 否则同名门店或同一官网页面会在不同候选之间撞 UNIQUE 约束。
  const sourceId = deterministicUuid(`${candidateId}:${candidate.provenance.surface}:${candidate.provenance.sourceUrl}`)
  const roles = plan.companyRoles.includes('all')
    ? ['possible_end_user' as const]
    : plan.companyRoles.filter((role) => role !== 'all')
  // 地图卡片上的「Website」按钮给的是企业真实官网；没有时才退回地图详情页链接
  // （富化阶段再打开它去读官网）。有真实官网就等于省掉一次详情页导航。
  const website = candidate.siteUrl ?? candidate.websiteUrl
  const domain = realWebsiteDomain(website)
  // 地图结果卡片上直接写着电话和地址——立刻收进候选，用户不必等富化阶段跑完才看到。
  // 电话仍然过 libphonenumber 校验并归一成 E.164；解析不出来就当没有，不入库脏号。
  const region = regionFromCountryName(plan.location.mode === 'global' ? undefined : plan.location.country)
  const phone = candidate.phone ? sanitizePhone(candidate.phone, 'map_field', region) : undefined
  return {
    candidateId,
    displayName: candidate.name,
    companyRoles: roles.length > 0 ? roles : ['possible_end_user'],
    ...(domain ? { primaryDomain: domain } : {}),
    ...(website ? { websiteUrl: website } : {}),
    ...(candidate.coordinates ? {
      latitude: candidate.coordinates.latitude,
      longitude: candidate.coordinates.longitude,
    } : {}),
    ...(candidate.address ? { address: candidate.address } : {}),
    contacts: phone ? [{ kind: 'phone' as const, value: phone.value, normalizedValue: phone.normalizedValue }] : [],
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
        ...(candidate.imageUrl ? { imageUrl: candidate.imageUrl } : {}),
        ...(candidate.resultTitle ? { resultTitle: candidate.resultTitle } : {}),
        ...(candidate.externalId ? { externalIdentity: candidate.externalId } : {}),
      },
    }],
    evidence: [...(phone ? [{
      field: 'phone' as const,
      value: phone.value,
      sourceUrl: candidate.provenance.sourceUrl,
      pageTitle: candidate.provenance.sourceTitle,
      collectedAt: candidate.provenance.collectedAt,
      method: 'map_field' as const,
      excerpt: candidate.phone ?? phone.value,
    }] : []), ...(candidate.resultTitle ? [{
      field: 'description' as const,
      value: candidate.resultTitle,
      sourceUrl: candidate.provenance.sourceUrl,
      pageTitle: candidate.provenance.sourceTitle,
      collectedAt: candidate.provenance.collectedAt,
      method: 'search_snippet' as const,
      excerpt: candidate.resultTitle.slice(0, 500),
    }] : []), {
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
// 返回丢弃原因（null = 通过），persist 阶段据此逐条打日志，不再静默。
export function companyLikeDropReason(
  candidate: SourceCandidate,
): 'redirect_unwrap_failed' | 'excluded_host' | 'garbage_name' | 'listicle' | null {
  // 结果链接是搜索引擎的跳转壳、且拆不出真实地址。回落成 google.com/bing.com
  // 会被排除名单当成“目录站”丢掉，两者的排查方向完全不同，必须分开记。
  if (candidate.unwrapFailed) return 'redirect_unwrap_failed'
  // 地图商家的 websiteUrl 是 google.com/maps/place/…，真实官网要等详情面板读出来。
  // 排除名单含 google.*，若不豁免会把所有地图候选全部误杀。
  if (candidate.websiteUrl && /\/maps\/place\//iu.test(candidate.websiteUrl)) return null
  if (candidate.websiteUrl && isExcludedHost(candidate.websiteUrl)) return 'excluded_host'
  // 搜索引擎结果页顶部的类型标签（Web / News / Maps / Images / Videos / Forums /
  // Shopping / AI Mode）会被整排采成“企业”。它们的共同特征是：名字是占位词，且没有官网。
  // 名字是占位词但**有**官网的情况要保留——那是真企业，只是链接文字写着 "Website"，
  // 名字会在爬完官网后被更可靠的来源修正。
  if (!candidate.websiteUrl && looksLikeGarbageName(candidate.name)) return 'garbage_name'
  // 图片结果的播放量/库存计数偶尔会被渲染成 a.LBcIee 文本。即便卡片带了链接，
  // 它也不是企业名，更不能被后续拿去推断“官网”。
  if (/^\s*\d+(?:\.\d+)?\s*[kmg]?\+?\s*(?:views?|results?|images?)?\s*$/iu.test(candidate.name)) return 'garbage_name'
  return looksLikeListicle(candidate.name) || (candidate.resultTitle && looksLikeListicle(candidate.resultTitle))
    ? 'listicle' : null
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
    const host = new URL(value).hostname.replace(/^www\./iu, '').toLowerCase()
    // 最后一道防线：不像主机名的一律不当域名。页面侧解析出错时（真实案例：
    // 视频结果的 "32.5K+ views" 被当成 cite 域名）不能让它污染库。
    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/u.test(host)
      ? host
      : undefined
  } catch {
    return undefined
  }
}
