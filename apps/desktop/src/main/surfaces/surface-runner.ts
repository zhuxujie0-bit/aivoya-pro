import type { SearchPlan, SearchSurface } from '@aivoya/contracts'
import type { AllowedBrowserCommand } from '../automation/commands.js'
import type { PageSnapshot, SourceCandidate, SurfaceAdapter } from './surface-adapter.js'

interface RunnerBrowser {
  navigate(url: string): Promise<void>
  snapshot(): Promise<PageSnapshot>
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
}

export class SurfaceRunner {
  #state: SurfaceRunnerState = { status: 'idle', uniqueCandidateCount: 0 }
  #halted = false
  #cancelled = false

  constructor(
    private readonly browser: RunnerBrowser,
    private readonly registry: RunnerRegistry,
    private readonly options: {
      readonly onCandidates?: (candidates: readonly SourceCandidate[]) => void | Promise<void>
      readonly delay?: (milliseconds: number) => Promise<void>
      readonly now?: () => number
    } = {},
  ) {}

  state(): SurfaceRunnerState {
    return this.#state
  }

  async run(plan: SearchPlan): Promise<void> {
    this.#halted = false
    this.#cancelled = false
    const startedAt = this.now()
    const identities = new Set<string>()
    const countedIdentities = new Set<string>()
    let navigations = 0
    this.#state = { status: 'running', uniqueCandidateCount: 0 }
    try {
      for (const task of plan.tasks.filter(({ enabled }) => enabled)) {
        if (this.#cancelled) break
        if (countedIdentities.size >= plan.targetCount) break
        const adapter = this.registry.get(task.surface)
        // 地图任务：以用户选点为圆心做 3×3 网格搜索（邻域偏移 0.8×半径）。
        // 单个视口 Google 地图一般只返回约 20 条，网格扩展才能凑满目标数量；
        // 距离判定始终以用户原始选点为准（见下方 mapContext），网格外结果会被丢弃。
        const cellPlans = task.surface === 'google_maps' ? mapGridCellPlans(plan) : [plan]
        const mapContext = plan.location.mode === 'radius'
          ? { ...(plan.location.center ? { center: plan.location.center } : {}), radiusKm: plan.location.radiusKm }
          : undefined
        let taskCandidates = 0
        for (const cellPlan of cellPlans) {
        if (this.#cancelled || countedIdentities.size >= plan.targetCount) break
        this.#state = { status: 'running', activeTaskId: task.id, uniqueCandidateCount: countedIdentities.size }
        await this.browser.navigate(adapter.startUrl(task, cellPlan).toString())
        navigations += 1
        if ((task.surface === 'google_lens' || task.surface === 'bing_visual_search') && task.imageAssetIds[0]) {
          await this.delay(delayFor(task.id, 0))
          const entrySnapshot = await this.browser.snapshot()
          const entrySignal = adapter.inspect(entrySnapshot)
          if (entrySignal.kind === 'verification') {
            this.#halted = true
            this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: countedIdentities.size, reason: entrySignal.reason }
            return
          }
          if (entrySignal.kind === 'consent') {
            const reject = entrySnapshot.elements.find(({ kind }) => kind === 'consent_reject')
            if (!reject) {
              this.#halted = true
              this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: countedIdentities.size, reason: 'consent' }
              return
            }
            await this.browser.execute({ kind: 'click_recognized', targetId: reject.id })
            await this.delay(delayFor(task.id, 1))
          }
          await this.browser.execute({ kind: 'upload_plan_image', localAssetId: task.imageAssetIds[0] })
        }
        let noNewResultIterations = 0
        while (taskCandidates < task.resultLimit && countedIdentities.size < plan.targetCount) {
          if (this.#halted || this.#cancelled) return
          if (this.now() - startedAt > 20 * 60_000 || navigations > 50 || noNewResultIterations >= 3) break
          await this.delay(delayFor(task.id, noNewResultIterations))
          const snapshot = await this.browser.snapshot()
          if (this.#halted || this.#cancelled) return
          const signal = adapter.inspect(snapshot)
          if (signal.kind === 'verification') {
            this.#halted = true
            this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: countedIdentities.size, reason: signal.reason }
            return
          }
          if (signal.kind === 'exhausted') break
          if (signal.kind === 'consent') {
            const reject = snapshot.elements.find(({ kind }) => kind === 'consent_reject')
            if (reject) {
              await this.browser.execute({ kind: 'click_recognized', targetId: reject.id })
              continue
            }
            this.#state = { status: 'needs_user', activeTaskId: task.id, uniqueCandidateCount: countedIdentities.size, reason: 'consent' }
            this.#halted = true
            return
          }
          if (signal.kind !== 'ready') {
            noNewResultIterations += 1
            // 代理/网络抖动时起始页可能加载失败（如 “can't reach the internet”），
            // 直接放弃会整轮 0 条，这里在退出前重新加载起始页再试。
            if (signal.kind === 'unrecognized' && noNewResultIterations <= 2) {
              await this.browser.navigate(adapter.startUrl(task, cellPlan).toString())
              navigations += 1
            }
            continue
          }
          const candidates = adapter.extractCandidates(snapshot, task, mapContext)
          const fresh = candidates.filter((candidate) => {
            // 地图结果按真实坐标过滤：超出用户所选半径的直接丢弃（不入库、不计数）
            if (task.surface.includes('maps') && candidate.provenance.distanceStatus === 'outside_radius') return false
            const identity = candidate.externalId ?? candidate.websiteUrl ?? candidate.name.toLocaleLowerCase('en')
            if (identities.has(identity)) return false
            identities.add(identity)
            countedIdentities.add(identity)
            if (candidate.websiteUrl) this.browser.allowDiscoveredUrl(candidate.websiteUrl)
            return true
          }).slice(0, task.resultLimit - taskCandidates)
          if (fresh.length === 0) noNewResultIterations += 1
          else noNewResultIterations = 0
          taskCandidates += fresh.length
          if (fresh.length > 0) await this.options.onCandidates?.(fresh)
          this.#state = { status: 'running', activeTaskId: task.id, uniqueCandidateCount: countedIdentities.size }
          const command = adapter.nextCommand(snapshot, { started: true, noNewResultIterations })
          if (!command) break
          await this.browser.execute(command)
          if (command.kind === 'navigate' || command.kind === 'go_back' || command.kind === 'click_recognized') navigations += 1
        }
        }
      }
      this.#state = { status: 'completed', uniqueCandidateCount: countedIdentities.size }
    } catch (error) {
      this.#state = {
        status: 'failed',
        uniqueCandidateCount: countedIdentities.size,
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

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private delay(milliseconds: number): Promise<void> {
    return this.options.delay?.(milliseconds) ?? new Promise((resolve) => setTimeout(resolve, milliseconds))
  }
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
