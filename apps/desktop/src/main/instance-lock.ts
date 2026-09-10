export interface FocusableDesktopWindow {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

interface SingleInstanceApp {
  requestSingleInstanceLock(): boolean
  quit(): void
  on(event: 'second-instance', listener: () => void): unknown
}

export interface InstanceLockController {
  readonly primary: boolean
  registerWindow(window: FocusableDesktopWindow): void
}

/**
 * SQLite 与 persist:aivoya-public-search 都不能被两个 Electron 主进程同时使用。
 * 第二次启动只负责唤醒已有窗口，绝不能继续 bootstrap 去碰 profile。
 */
export function installInstanceLock(app: SingleInstanceApp): InstanceLockController {
  let window: FocusableDesktopWindow | undefined
  let focusPending = false
  const primary = app.requestSingleInstanceLock()

  const focusPrimary = () => {
    if (!window || window.isDestroyed()) {
      focusPending = true
      return
    }
    focusPending = false
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  if (!primary) {
    app.quit()
    return { primary, registerWindow: () => undefined }
  }

  app.on('second-instance', focusPrimary)
  return {
    primary,
    registerWindow(next) {
      window = next
      if (focusPending) focusPrimary()
    },
  }
}
