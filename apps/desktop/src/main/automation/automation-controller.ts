import type { SearchPlan } from '@aivoya/contracts'
import type { AllowedBrowserCommand } from './commands.js'

export type PageSignal =
  | Readonly<{ kind: 'ready' }>
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'consent' }>
  | Readonly<{ kind: 'verification'; reason: string }>
  | Readonly<{ kind: 'exhausted' }>
  | Readonly<{ kind: 'unrecognized' }>

export interface AutomationBrowser {
  execute(command: AllowedBrowserCommand): Promise<void> | void
  abortActive(): void
}

export interface AutomationRecognizer {
  inspect(): Promise<PageSignal>
  nextCommand?(plan: SearchPlan): AllowedBrowserCommand | null
}

export type AutomationStatus = 'idle' | 'running' | 'paused' | 'needs_user' | 'user_controlled' | 'completed'

export interface AutomationState {
  readonly status: AutomationStatus
  readonly planId?: string
  readonly reason?: string
}

export class AutomationController {
  #plan: SearchPlan | undefined
  #state: AutomationState = { status: 'idle' }

  constructor(
    private readonly browser: AutomationBrowser,
    private readonly recognizer: AutomationRecognizer,
  ) {}

  state(): AutomationState {
    return this.#state
  }

  start(plan: SearchPlan): void {
    this.#plan = plan
    this.#state = { status: 'running', planId: plan.id }
  }

  pause(): void {
    if (this.#state.status !== 'running') return
    this.browser.abortActive()
    this.#state = { ...this.#state, status: 'paused' }
  }

  resume(): void {
    if (this.#state.status !== 'paused' || !this.#plan) return
    this.#state = { status: 'running', planId: this.#plan.id }
  }

  takeOver(): void {
    if (this.#state.status === 'idle' || this.#state.status === 'completed') return
    this.browser.abortActive()
    this.#state = { ...this.#state, status: 'user_controlled' }
  }

  returnControl(): void {
    if (this.#state.status !== 'user_controlled') return
    if (!this.#plan) throw new Error('AUTOMATION_PLAN_MISSING')
    this.#state = { status: 'running', planId: this.#plan.id }
  }

  async tick(): Promise<void> {
    if (this.#state.status !== 'running' || !this.#plan) return
    const signal = await this.recognizer.inspect()
    if (signal.kind === 'verification') {
      this.browser.abortActive()
      this.#state = { status: 'needs_user', planId: this.#plan.id, reason: signal.reason }
      return
    }
    if (signal.kind === 'exhausted') {
      this.#state = { status: 'completed', planId: this.#plan.id }
      return
    }
    if (signal.kind !== 'ready') return
    const command = this.recognizer.nextCommand?.(this.#plan)
    if (command) await this.browser.execute(command)
  }
}
