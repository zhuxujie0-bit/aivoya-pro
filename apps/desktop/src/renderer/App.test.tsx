// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchPlan, TaskDraft } from '@aivoya/contracts'
import type { AivoyaDesktopBridge } from '../shared/ipc.js'
import { App } from './App.js'

const activePlan = makePlan('10000000-0000-4000-8000-000000000001', 'active')
const queuedPlan = makePlan('10000000-0000-4000-8000-000000000002', 'queued')
const draft: TaskDraft = {
  originalInput: 'queued', companyRoles: ['distributor'], exclusions: [], location: { mode: 'global' },
  targetCount: 20, channels: ['google_search'], images: [],
  confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
}

// 默认视图是对话式找客户（FindChat）：从这里发起第二个任务。
vi.mock('./features/planner/FindChat.js', () => ({
  FindChat: ({ onPlan }: { onPlan: (plan: SearchPlan, value: TaskDraft) => Promise<void> }) => (
    <button type="button" onClick={() => void onPlan(queuedPlan, draft)}>提交第二个任务</button>
  ),
}))
vi.mock('./features/planner/DirectSearch.js', () => ({ DirectSearch: () => <div /> }))
vi.mock('./features/browser/BrowserPane.js', () => ({
  BrowserPane: ({ plan }: { plan?: SearchPlan }) => <div data-testid="visible-plan">{plan?.id ?? 'none'}</div>,
}))
vi.mock('./features/results/LeadPoolPage.js', () => ({ LeadPoolPage: () => <div /> }))
vi.mock('./features/tasks/TasksPage.js', () => ({ TasksPage: () => <div>任务页</div> }))
vi.mock('./features/settings/SettingsPage.js', () => ({ SettingsPage: () => <div /> }))
vi.mock('./features/channels/linkedin/LinkedInPage.js', () => ({ LinkedInPage: () => <div /> }))

function makePlan(id: string, input: string): SearchPlan {
  return {
    id, originalInput: input, translatedIntent: input, companyRoles: ['distributor'], exclusions: [],
    location: { mode: 'global' }, targetCount: 20, images: [],
    tasks: [{
      id: id.replace(/.$/u, '9'), surface: 'google_search', englishQuery: input,
      resultLimit: 20, imageAssetIds: [], enabled: true, status: 'draft',
    }],
  }
}

function storedTask(plan: SearchPlan, status: 'running' | 'queued', queueSeq: number) {
  return {
    id: plan.id, draft: { ...draft, originalInput: plan.originalInput }, plan, status, queueSeq,
    checkpoint: null, lastError: null,
    createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('App collection queue', () => {
  it('keeps the active browser plan when another plan is queued', async () => {
    const enqueuePlan = vi.fn(async () => ({
      task: storedTask(queuedPlan, 'queued', 2),
      activePlanId: activePlan.id,
      queued: [{ taskId: queuedPlan.id, position: 1 }],
      disposition: 'queued' as const,
      position: 1,
    }))
    const bridge = {
      auth: { state: async () => ({
        signedIn: true, secureStorageUnavailable: false,
        principal: {
          user: { id: activePlan.id, email: 'user@example.com', displayName: 'User', locale: 'zh-CN' },
          tenant: { id: queuedPlan.id, slug: 'test', name: 'Test', timezone: 'Asia/Shanghai', locale: 'zh-CN' },
          membership: { id: '10000000-0000-4000-8000-000000000003', roles: ['owner'] },
          permissions: [], entitlements: [], sessionExpiresAt: '2099-01-01T00:00:00.000Z',
        },
        accessExpiresAt: '2099-01-01T00:00:00.000Z',
      }) },
      tasks: {
        queueState: async () => ({ activePlanId: activePlan.id, queued: [] }),
        list: async () => [storedTask(activePlan, 'running', 1)],
        enqueuePlan,
      },
    } as unknown as AivoyaDesktopBridge
    Object.defineProperty(window, 'aivoyaDesktop', { configurable: true, value: bridge })

    render(<App />)
    const user = userEvent.setup()
    // 浏览器默认收起（后台隐藏采集）：先点浮动按钮展开，才能观察 BrowserPane 的可见计划。
    await user.click(await screen.findByRole('button', { name: '展开浏览器' }))
    await waitFor(() => expect(screen.getByTestId('visible-plan').textContent).toBe(activePlan.id))
    await user.click(screen.getByRole('button', { name: '提交第二个任务' }))
    // 队列提示挂在默认收起的左面板里；展开后可见（默认对话视图由 FindChat 自身给「排队中」反馈）。
    await user.click(screen.getByRole('button', { name: '展开面板' }))

    expect((await screen.findByRole('status')).textContent).toContain('已加入队列 · 前面还有 1 个任务')
    expect(screen.getByTestId('visible-plan').textContent).toBe(activePlan.id)
    expect(enqueuePlan).toHaveBeenCalledOnce()
  })
})
