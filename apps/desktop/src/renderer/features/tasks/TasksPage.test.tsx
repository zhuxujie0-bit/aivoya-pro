// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchPlan, TaskDraft } from '@aivoya/contracts'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import type { CollectionTask } from '../../../shared/models.js'
import { TasksPage } from './TasksPage.js'

const draft: TaskDraft = {
  originalInput: 'fasteners', companyRoles: ['distributor'], exclusions: [], location: { mode: 'global' },
  targetCount: 20, channels: ['google_search'], images: [],
  confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
}

function task(id: string, status: CollectionTask['status'], queueSeq: number): CollectionTask {
  const plan: SearchPlan = {
    id, originalInput: draft.originalInput, translatedIntent: draft.originalInput,
    companyRoles: draft.companyRoles, exclusions: [], location: draft.location, targetCount: 20, images: [],
    tasks: [{ id: id.replace(/.$/u, '9'), surface: 'google_search', englishQuery: 'fasteners', resultLimit: 20, imageAssetIds: [], enabled: true, status: 'draft' }],
  }
  return {
    id, draft, plan, status, queueSeq, checkpoint: null, lastError: null,
    createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
  }
}

afterEach(cleanup)

describe('TasksPage queue controls', () => {
  it('shows derived position and cancels a queued task without cancelling the browser', async () => {
    const queued = task('20000000-0000-4000-8000-000000000002', 'queued', 2)
    const cancel = vi.fn(async () => ({ activePlanId: null, queued: [] }))
    const browserCancel = vi.fn()
    const bridge = {
      tasks: { list: async () => [queued], queueState: async () => ({ activePlanId: null, queued: [{ taskId: queued.id, position: 1 }] }), cancel },
      browser: { cancel: browserCancel },
    } as unknown as AivoyaDesktopBridge

    render(<TasksPage bridge={bridge} />)
    expect(await screen.findByText('队列第 1 个')).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: '取消排队' }))

    await waitFor(() => expect(cancel).toHaveBeenCalledWith({ taskId: queued.id }))
    expect(browserCancel).not.toHaveBeenCalled()
  })

  it('uses task-specific cancellation for an active row so a promoted task cannot be cancelled by mistake', async () => {
    const running = task('20000000-0000-4000-8000-000000000004', 'running', 1)
    const cancel = vi.fn(async () => ({ activePlanId: null, queued: [] }))
    const browserCancel = vi.fn()
    const bridge = {
      tasks: { list: async () => [running], queueState: async () => ({ activePlanId: running.id, queued: [] }), cancel },
      browser: { cancel: browserCancel },
    } as unknown as AivoyaDesktopBridge

    render(<TasksPage bridge={bridge} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: '取消' }))
    await waitFor(() => expect(cancel).toHaveBeenCalledWith({ taskId: running.id }))
    expect(browserCancel).not.toHaveBeenCalled()
  })

  it('resumes the active paused task through task-specific resume', async () => {
    const paused = task('20000000-0000-4000-8000-000000000003', 'paused', 1)
    const resume = vi.fn(async () => ({ activePlanId: paused.id, queued: [] }))
    const bridge = {
      tasks: { list: async () => [paused], queueState: async () => ({ activePlanId: paused.id, queued: [] }), resume },
      browser: { cancel: vi.fn() },
    } as unknown as AivoyaDesktopBridge

    render(<TasksPage bridge={bridge} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: '继续' }))
    await waitFor(() => expect(resume).toHaveBeenCalledWith({ taskId: paused.id }))
  })
})
