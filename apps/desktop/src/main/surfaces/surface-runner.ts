import type { SearchPlan, SearchSurface } from '@aivoya/contracts'
import { isAbortedNavigation, type AllowedBrowserCommand } from '../automation/commands.js'
import type { PageSnapshot, SourceCandidate, SurfaceAdapter } from './surface-adapter.js'

interface RunnerBrowser {
  navigate(url: string): Promise<void>
  // 快照脚本由渠道适配器提供——BrowserHost 只执行，不再决定选择器。
  snapshot(script: string): Promise<PageSnapshot>
  execute(command: AllowedBrowserCommand): Promise<void> | void
  allowDiscoveredUrl(url: string): void
}

interface RunnerRegistry {
  get(surface: SearchSurface): SurfaceAdapter
}

export interface SurfaceRunnerState {
  readonly status: 'idle' | 'running' | 'needs_user' | 'completed' | 'failed'
  readonly activeTaskId?: string
  readonly uniqueCandidateCount: number
  readonly reason?: string
  /** 已经跑完的检索任务。用户「跳过此任务」后重启 runner 时用它避免重跑。 */
  readonly finishedTaskIds?: readonly string[]
  /**
   * 当前进度。地图计划是 N 条检索式 × 9 个网格，一轮十几分钟，
   * 中途「已发现」的数字可能长时间不动——必须让用户看出它一直在跑。
   */
  readonly activeQuery?: string
  readonly taskProgress?: { readonly index: number; readonly total: number }
  readonly cellProgress?: { readonly index: number; readonly total: number }
}

export class SurfaceRunner {
  #state: SurfaceRunnerState = { status: 'idle', uniqueCandidateCount: 0 }
  #halted = false
  #cancelled = false
  #finishedTaskIds = new Set<string>()

  constructor(
    private readonly browser: RunnerBrowser,
    private readonly registry: RunnerRegistry,
    private readonly options: {
      readonly onCandidates?: (candidates: readonly SourceCandidate[]) => void | Promise<void>
      /**
       * 实际入库的候选数量。「找 20 家」要的是列表里真有 20 行，而不是
       * runner 认到 20 个身份——去重合并会让后者虚高，用户看到
       * 「18/20 家」但列表只有 14 条。
       */
      readonly persistedCount?: () => number
      readonly delay?: (milliseconds: number) => Promise<void>
      readonly now?: () => number
    } = {},
  ) {}

  state(): SurfaceRunnerState {
    return { ...this.#state, finishedTaskIds: [...this.#finishedTaskIds] }
  }

  /**
   * `skipTaskIds` 让用户能跳过被验证码卡住的那条检索式，或跳过已经跑完的任务
   * （「跳过此任务」是靠重启 runner 实现的，不带这个集合就会从头再跑一遍）。
   */
  async run(plan: SearchPlan, options: { readonly skipTaskIds?: readonly string[] } = {}): Promise<void> {
    this.#halted = false
    this.#finishedTaskIds.clear()
    this.#cancelled = false
    const skipped = new Set(options.skipTaskIds ?? [])
    const startedAt = this.now()
    const identities = new Set<string>()
    const countedIdentities = new Set<string>()
    let navigations = 0
    const collected = () => this.options.persistedCount?.() ?? countedIdentities.size
    this.#state = { status: 'running', uniqueCandidateCount: 0 }
    try {
      const enabledTasks = plan.tasks.filter(({ enabled }) => enabled)
      for (const [taskIndex, task] of enabledTasks.entries()) {
        if (this.#cancelled) break
        if (skipped.has(task.id)) continue
        if (collected() >= plan.targetCount) break
        const adapter = this.registry.get(task.surface)
        // 地图任务：以用户选点为圆心做 3×3 网格搜索（邻域偏移 0.8×半径）。
        // 单个视口 Google 地图一般只返回约 20 条，网格扩展才能凑满目标数量；
        // 距离判定始终以用户原始选点为准（见下方 mapContext），网格外结果会被丢弃。
        const cellPlans = task.surface === 'google_maps' ? mapGridCellPlans(plan) : [plan]
        const mapContext = plan.location.mode === 'radius'
          ? { ...(plan.location.center ? { center: plan.location.center } : {}), radiusKm: plan.location.radiusKm }
          : undefined
        let taskCandidates = 0
        for (const [cellIndex, cellPlan] of cellPlans.entries()) {
        if (this.#cancelled || collected() >= plan.targetCount) break
        this.#state = {
          status: 'running', activeTaskId: task.id, uniqueCandidateCount: collected(),
          activeQuery: task.englishQuery,
          taskProgress: { index: taskIndex + 1, total: enabledTasks.length },
          cellProgress: { index: cellIndex + 1, total: cellPlans.length },
        }
        const startUrl = adapter.startUrl(task, cellPlan).toString()
        if (!await this.navigateWithRetry(startUrl)) return
        navigations += 1
        if ((task.surface === 'google_lens' || task.surface === 'bing_visual_search') && task.imageAssetIds[0]) {
          await this.delay(delayFor(task.id, 0))
          const entrySnapshot = await this.browser.snapshot(adapter.pageScript())
          const entrySignal = adapter.inspect(entrySnapshot)
          if (entrySignal.kind === 'verification') {
            this.#halted = true
            this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: collected(), reason: entrySignal.reason, finishedTaskIds: [...this.#finishedTaskIds] }
            return
          }
          if (entrySignal.kind === 'consent') {
            const reject = entrySnapshot.elements.find(({ kind }) => kind === 'consent_reject')
            if (!reject) {
              this.#halted = true
              this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: collected(), reason: 'consent', finishedTaskIds: [...this.#finishedTaskIds] }
              return
            }
            await this.browser.execute({ kind: 'click_recognized', targetId: reject.id })
            await this.delay(delayFor(task.id, 1))
          }
          await this.browser.execute({ kind: 'upload_plan_image', localAssetId: task.imageAssetIds[0] })
        }
        let noNewResultIterations = 0
        while (taskCandidates < task.resultLimit && collected() < plan.targetCount) {
          if (this.#halted || this.#cancelled) return
          if (this.now() - startedAt > 20 * 60_000 || navigations > 50 || noNewResultIterations >= 3) break
          await this.delay(delayFor(task.id, noNewResultIterations))
          const snapshot = await this.browser.snapshot(adapter.pageScript())
          if (this.#halted || this.#cancelled) return
          const signal = adapter.inspect(snapshot)
          if (signal.kind === 'verification') {
            this.#halted = true
            this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: collected(), reason: signal.reason, finishedTaskIds: [...this.#finishedTaskIds] }
            return
          }
          if (signal.kind === 'exhausted') break
          if (signal.kind === 'consent') {
            const reject = snapshot.elements.find(({ kind }) => kind === 'consent_reject')
            if (reject) {
              await this.browser.execute({ kind: 'click_recognized', targetId: reject.id })
              continue
            }
            this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: collected(), reason: 'consent', finishedTaskIds: [...this.#finishedTaskIds] }
            this.#halted = true
            return
          }
          if (signal.kind !== 'ready') {
            noNewResultIterations += 1
            // 代理/网络抖动时起始页可能加载失败（如 “can't reach the internet”），
            // 直接放弃会整轮 0 条，这里在退出前重新加载起始页再试。
            if (signal.kind === 'unrecognized' && noNewResultIterations <= 2) {
              if (!await this.navigateWithRetry(startUrl)) return
              navigations += 1
            }
            continue
          }
          const candidates = adapter.extractCandidates(snapshot, task, mapContext)
          // 半径不再拦截任何结果：抓到的商家一律入库，距离只作为展示信息
          // （provenance.distanceKm 一路写进 sources[0].metadata，列表里显示「距中心 N km」）。
          // 曾经把圈外的直接丢掉，农村选点时 13 条里丢 10 条，100 家的目标只出 3 家。
          const fresh = candidates.filter((candidate) => {
            const identity = candidateIdentity(candidate)
            if (identities.has(identity)) return false
            identities.add(identity)
            countedIdentities.add(identity)
            if (candidate.websiteUrl) this.browser.allowDiscoveredUrl(candidate.websiteUrl)
            return true
          }).slice(0, task.resultLimit - taskCandidates)
          if (candidates.length === 0) {
            // 「搜索了却一条都没采到」必须说明原因，不能只是安静地翻下一页。
            console.warn(`[page] ${task.surface} 0 结果 url=${snapshot.url.slice(0, 110)}`
              + ` 实况=${JSON.stringify(snapshot.diagnostics ?? {})}`
              + ` 正文=${snapshot.visibleText.slice(0, 120)}`)
          }
          if (fresh.length === 0) noNewResultIterations += 1
          else noNewResultIterations = 0
          taskCandidates += fresh.length
          if (fresh.length > 0) await this.options.onCandidates?.(fresh)
          this.#state = {
          status: 'running', activeTaskId: task.id, uniqueCandidateCount: collected(),
          activeQuery: task.englishQuery,
          taskProgress: { index: taskIndex + 1, total: enabledTasks.length },
          cellProgress: { index: cellIndex + 1, total: cellPlans.length },
        }
          const command = adapter.nextCommand(snapshot, { started: true, noNewResultIterations })
          if (!command) break
          await this.browser.execute(command)
          if (command.kind === 'navigate' || command.kind === 'go_back' || command.kind === 'click_recognized') navigations += 1
        }
        }
        this.#finishedTaskIds.add(task.id)
      }
      this.#state = {
        status: 'completed',
        uniqueCandidateCount: collected(),
        finishedTaskIds: [...this.#finishedTaskIds],
      }
    } catch (error) {
      this.#state = {
        status: 'failed',
        uniqueCandidateCount: collected(),
        reason: error instanceof Error ? error.message : 'SURFACE_RUNNER_FAILED',
      }
      throw error
    }
  }

  pause(): void {
    if (this.#state.status !== 'running') return
    this.#halted = true
    this.#state = { ...this.#state, status: 'idle' }
  }

  cancel(): void {
    this.#cancelled = true
    this.#halted = true
  }

  private async navigateWithRetry(url: string): Promise<boolean> {
    const maximumAttempts = 3
    for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
      if (this.#halted || this.#cancelled) return false
      try {
        await this.browser.navigate(url)
        return true
      } catch (error) {
        if (this.#halted || this.#cancelled) return false
        const message = error instanceof Error ? error.message : String(error)
        if (!isRetryableNavigationError(message) || attempt === maximumAttempts) {
          if (attempt === 1) throw error
          throw new Error(`NAVIGATION_FAILED after ${attempt} attempts: ${message}`)
        }
        console.warn(`[navigate] 第 ${attempt}/${maximumAttempts} 次加载失败，准备重试 url=${url.slice(0, 160)} error=${message.slice(0, 180)}`)
        await this.delay(attempt * 1_000)
      }
    }
    return false
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private delay(milliseconds: number): Promise<void> {
    return this.options.delay?.(milliseconds) ?? new Promise((resolve) => setTimeout(resolve, milliseconds))
  }
}

// 身份优先用地图的稳定地点 ID，其次官网，最后才是商号。
function candidateIdentity(candidate: SourceCandidate): string {
  return candidate.externalId ?? candidate.websiteUrl ?? candidate.name.toLocaleLowerCase('en')
}


function isRetryableNavigationError(message: string): boolean {
  // 中止不是失败，更不该重试——见 isAbortedNavigation 对空 errorDescription 的说明。
  if (isAbortedNavigation(message) || /BROWSER_NAVIGATION_FORBIDDEN|DISCOVERED_URL_FORBIDDEN/iu.test(message)) return false
  return /ERR_FAILED|ERR_TIMED_OUT|ERR_CONNECTION_(?:RESET|CLOSED)|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED|ERR_PROXY_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED/iu.test(message)
}

function delayFor(taskId: string, iteration: number): number {
  // 节奏过密是触发 Google 验证码的主因之一，保持 5–12 秒的拟人随机间隔。
  const seed = [...taskId].reduce((total, character) => total + character.charCodeAt(0), iteration * 97)
  return 5_000 + (seed % 7_001)
}

// 以用户选点为中心生成 3×3 搜索网格（邻域偏移 0.8×半径，保证视口有重叠、不漏缝隙）。
// 无中心点（城市文本模式）时退回单格。
function mapGridCellPlans(plan: SearchPlan): readonly SearchPlan[] {
  if (plan.location.mode !== 'radius' || !plan.location.center) return [plan]
  const { latitude, longitude } = plan.location.center
  const latitudeStep = (plan.location.radiusKm * 0.8) / 111
  const longitudeStep = (plan.location.radiusKm * 0.8) / (111 * Math.max(0.2, Math.cos(latitude * Math.PI / 180)))
  const offsets = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const
  return offsets.map(([dLat, dLng]) => ({
    ...plan,
    location: {
      ...plan.location,
      center: {
        latitude: latitude + dLat * latitudeStep,
        longitude: longitude + dLng * longitudeStep,
      },
    },
  }))
}
