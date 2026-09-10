import { describe, expect, it, vi } from 'vitest'
import { installInstanceLock, type FocusableDesktopWindow } from './instance-lock.js'

function fakeApp(primary: boolean) {
  let secondInstance: (() => void) | undefined
  return {
    app: {
      requestSingleInstanceLock: vi.fn(() => primary),
      quit: vi.fn(),
      on: vi.fn((_event: 'second-instance', listener: () => void) => { secondInstance = listener }),
    },
    fireSecondInstance: () => secondInstance?.(),
  }
}

function fakeWindow(minimized = false): FocusableDesktopWindow & {
  restore: ReturnType<typeof vi.fn>
  show: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
} {
  return {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  }
}

describe('desktop single-instance lock', () => {
  it('quits a secondary process before it can bootstrap', () => {
    const value = fakeApp(false)
    const controller = installInstanceLock(value.app)

    expect(controller.primary).toBe(false)
    expect(value.app.quit).toHaveBeenCalledOnce()
    expect(value.app.on).not.toHaveBeenCalled()
  })

  it('restores and focuses the primary window', () => {
    const value = fakeApp(true)
    const controller = installInstanceLock(value.app)
    const window = fakeWindow(true)
    controller.registerWindow(window)

    value.fireSecondInstance()

    expect(window.restore).toHaveBeenCalledOnce()
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.focus).toHaveBeenCalledOnce()
  })

  it('does not lose a second-instance event arriving before window creation', () => {
    const value = fakeApp(true)
    const controller = installInstanceLock(value.app)
    value.fireSecondInstance()
    const window = fakeWindow()

    controller.registerWindow(window)

    expect(window.restore).not.toHaveBeenCalled()
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.focus).toHaveBeenCalledOnce()
  })
})
