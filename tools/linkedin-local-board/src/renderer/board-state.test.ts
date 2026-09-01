import { expect, it, vi } from 'vitest'

import { startBoardPolling } from './board-state'

const emptyRuntime = {
  schemaVersion: 2,
  updatedAt: '2026-09-01T00:00:00.000Z',
  browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
  account: null,
  job: {
    status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
    currentName: null, currentAction: '等待开始',
  },
  currentRecord: null,
  recentResults: [],
}

it('每秒读取真实状态并在卸载后停止', async () => {
  vi.useFakeTimers()
  const fetchState = vi.fn().mockResolvedValue({ runtime: emptyRuntime })
  const stop = startBoardPolling({ fetchState, onState: vi.fn(), intervalMs: 1_000 })

  await vi.advanceTimersByTimeAsync(2_000)
  expect(fetchState).toHaveBeenCalledTimes(3)

  stop()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(fetchState).toHaveBeenCalledTimes(3)
  vi.useRealTimers()
})
