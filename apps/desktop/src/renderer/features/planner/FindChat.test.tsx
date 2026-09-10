// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { FindChat } from './FindChat.js'
import { clearFindChat } from './find-chat-store.js'

// Leaflet 需要真实布局，jsdom 里桩掉 MapPicker（默认关键词模式也不会渲染它）。
vi.mock('./MapPicker.js', () => ({ MapPicker: () => null }))

afterEach(() => { cleanup(); clearFindChat() })

const PLAN = {
  id: '10000000-0000-4000-8000-000000000010',
  originalInput: 'ningbo stamping',
  translatedIntent: 'ningbo stamping',
  companyRoles: ['buyer'],
  exclusions: [],
  location: { mode: 'global' },
  targetCount: 50,
  images: [],
  tasks: [{
    id: '10000000-0000-4000-8000-000000000011',
    surface: 'google_search',
    englishQuery: 'ningbo stamping',
    resultLimit: 50,
    imageAssetIds: [],
    enabled: true,
    status: 'draft',
  }],
}

function makeBridge(generate = vi.fn(async () => PLAN)) {
  return {
    planner: { generate },
    results: { list: vi.fn(async () => ({ candidates: [] })) },
    tasks: { list: vi.fn(async () => []) },
    browser: { state: vi.fn(async () => ({ automation: { status: 'running', uniqueCandidateCount: 0, userControlled: false, cancelled: false, phase: 'searching', enrich: { done: 0, total: 0 }, queuedPlanIds: [] } })) },
    models: {
      list: vi.fn(async () => ({ models: [{ id: 'deepseek-v4', label: 'DeepSeek V4', provider: 'DeepSeek', configured: true }], currentId: 'deepseek-v4' })),
      set: vi.fn(async () => ({ models: [], currentId: 'deepseek-v4' })),
    },
  } as unknown as AivoyaDesktopBridge
}

describe('FindChat', () => {
  it('先显示引导语，还没提交时不发起任何请求', () => {
    const generate = vi.fn(async () => PLAN)
    render(<FindChat bridge={makeBridge(generate)} onPlan={vi.fn()} onExpandBrowser={vi.fn()} onViewPool={vi.fn()} />)
    expect(screen.getByText('说说你要找什么客户，我去帮你找，找到的会实时出现在这里。')).toBeTruthy()
    expect(generate).not.toHaveBeenCalled()
  })

  it('提交需求：生成计划并启动采集（默认双通道网页搜索，浏览器不弹出）', async () => {
    const generate = vi.fn(async () => PLAN)
    const onPlan = vi.fn()
    render(<FindChat bridge={makeBridge(generate)} onPlan={onPlan} onExpandBrowser={vi.fn()} onViewPool={vi.fn()} />)
    const user = userEvent.setup()

    await user.type(screen.getByPlaceholderText('说说你要找的客户…'), 'ningbo stamping')
    await user.click(screen.getByRole('button', { name: '发送' }))

    expect(generate).toHaveBeenCalledOnce()
    const draft = (generate.mock.calls[0] as unknown as [{ draft: { channels: string[] } }])[0].draft
    // 无渠道则 localGeneratePlan 产不出任务，chat 必须兜底两条网页搜索。
    expect(draft.channels).toContain('google_search')
    expect(draft.channels).toContain('bing_search')
    expect(onPlan).toHaveBeenCalledOnce()
  })
})
