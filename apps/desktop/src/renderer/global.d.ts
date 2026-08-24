import type { AivoyaDesktopBridge } from '../shared/ipc.js'

declare global {
  interface Window { aivoyaDesktop: AivoyaDesktopBridge }
}

export {}
