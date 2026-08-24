import type { SearchPlan } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'
import { AutomationController } from './automation-controller.js'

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
