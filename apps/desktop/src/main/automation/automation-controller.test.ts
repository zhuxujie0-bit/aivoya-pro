import type { SearchPlan } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'
import { AutomationController } from './automation-controller.js'
import { isAbortedNavigation } from './commands.js'

const plan: SearchPlan = {
  id: '10000000-0000-4000-8000-000000000001',
  originalInput: '汽车冲压件',
  translatedIntent: 'automotive stamping parts',
  companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' }, targetCount: 50, images: [],
  tasks: [{
    id: '10000000-0000-4000-8000-000000000002', surface: 'google_search',
    englishQuery: 'automotive stamping parts buyers', resultLimit: 50,
    imageAssetIds: [], enabled: true, status: 'draft',
  }],
}

describe('AutomationController', () => {
  it('issues no commands while paused or user-controlled', async () => {
    const browser = { execute: vi.fn(), abortActive: vi.fn() }
    const recognizer = { inspect: vi.fn(async () => ({ kind: 'ready' as const })) }
    const controller = new AutomationController(browser, recognizer)
    controller.start(plan)
    controller.pause()
    await controller.tick()
    expect(browser.execute).not.toHaveBeenCalled()
    controller.takeOver()
    await controller.tick()
    expect(browser.execute).not.toHaveBeenCalled()
  })

  it('moves to needs_user and never executes when a recognizer reports verification', async () => {
    const browser = { execute: vi.fn(), abortActive: vi.fn() }
    const recognizer = { inspect: vi.fn(async () => ({ kind: 'verification' as const, reason: 'captcha' })) }
    const controller = new AutomationController(browser, recognizer)
    controller.start(plan)

    await controller.tick()

    expect(controller.state()).toMatchObject({ status: 'needs_user', reason: 'captcha' })
    expect(browser.execute).not.toHaveBeenCalled()
  })

  it('requires a fresh inspection after user control is returned', async () => {
    const browser = { execute: vi.fn(), abortActive: vi.fn() }
    const recognizer = { inspect: vi.fn(async () => ({ kind: 'ready' as const })) }
    const controller = new AutomationController(browser, recognizer)
    controller.start(plan)
    controller.takeOver()
    controller.returnControl()

    await controller.tick()

    expect(recognizer.inspect).toHaveBeenCalledTimes(1)
  })
})

describe('isAbortedNavigation', () => {
  // 真实事故：过完验证码继续时拿到 " (-3) loading 'https://www.google.com/search?…'"，
  // errorDescription 是空的，只有错误码。旧的 /ERR_ABORTED/ 字符串判定完全没命中，
  // 一次自己发起的中止被当成真实导航失败，整个采集任务被判 failed。
  it('recognises an abort reported with an empty description', () => {
    expect(isAbortedNavigation(new Error(" (-3) loading 'https://www.google.com/search?q=x'"))).toBe(true)
  })

  it('still recognises the named form and the errno property', () => {
    expect(isAbortedNavigation(new Error("ERR_ABORTED (-3) loading 'https://example.com'"))).toBe(true)
    expect(isAbortedNavigation(Object.assign(new Error('boom'), { errno: -3 }))).toBe(true)
  })

  it('does not swallow real navigation failures', () => {
    // -2 是 ERR_FAILED，-7 是 ERR_TIMED_OUT——这些必须继续冒泡并触发重试。
    expect(isAbortedNavigation(new Error("ERR_FAILED (-2) loading 'https://example.com'"))).toBe(false)
    expect(isAbortedNavigation(new Error("ERR_TIMED_OUT (-7) loading 'https://example.com'"))).toBe(false)
    expect(isAbortedNavigation(new Error('BROWSER_NAVIGATION_FORBIDDEN'))).toBe(false)
  })
})
