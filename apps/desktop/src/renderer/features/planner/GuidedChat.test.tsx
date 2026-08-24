// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { GuidedChat } from './GuidedChat.js'

afterEach(cleanup)

describe('GuidedChat', () => {
  it('asks for company roles first after a short product term', async () => {
    const interpret = vi.fn(async () => ({
      draft: {
        originalInput: '汽车冲压件', companyRoles: [], exclusions: [],
        location: { mode: 'global' as const }, targetCount: 50,
        channels: [], images: [], confirmedFields: [],
      },
      nextField: 'company_roles',
      question: '你希望寻找哪类企业？',
      choices: [
        { value: 'buyer', label: '采购商', recommended: true },
        { value: 'manufacturer', label: '制造商', recommended: false },
      ],
      imageAnalyses: [],
    }))
    const bridge = {
      planner: { interpret, generate: vi.fn() },
    } as unknown as AivoyaDesktopBridge
    const user = userEvent.setup()
    render(<GuidedChat bridge={bridge} onPlan={() => undefined} />)

    await user.type(screen.getByLabelText('客户搜索描述'), '汽车冲压件')
    await user.click(screen.getByRole('button', { name: '开始规划' }))

    expect(await screen.findByText('你希望寻找哪类企业？')).toBeTruthy()
    expect(screen.getByRole('button', { name: /采购商/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Google 地图/ }).hasAttribute('disabled')).toBe(true)
  })

  it('does not generate or launch a browser before explicit plan confirmation', async () => {
    const generate = vi.fn()
    const browserStart = vi.fn()
    const bridge = {
      planner: { interpret: vi.fn(), generate },
      browser: { start: browserStart },
    } as unknown as AivoyaDesktopBridge
    render(<GuidedChat bridge={bridge} onPlan={() => undefined} />)

    expect(screen.getByText('浏览器启动前不会访问 Google/Bing')).toBeTruthy()
    expect(generate).not.toHaveBeenCalled()
    expect(browserStart).not.toHaveBeenCalled()
  })
})
