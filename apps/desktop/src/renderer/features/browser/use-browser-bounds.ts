import { useEffect, type RefObject } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'

export function useBrowserBounds(
  bridge: AivoyaDesktopBridge,
  reference: RefObject<HTMLElement | null>,
  enabled: boolean,
  planId?: string,
): void {
  useEffect(() => {
    const element = reference.current
    if (!element || !enabled) return
    const report = () => {
      const bounds = element.getBoundingClientRect()
      void bridge.browser.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
        ...(planId ? { planId } : {}),
      })
    }
    const observer = new ResizeObserver(report)
    observer.observe(element)
    window.addEventListener('resize', report)
    report()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      void bridge.browser.setBounds({ x: 0, y: 0, width: 0, height: 0, ...(planId ? { planId } : {}) })
    }
  }, [bridge, enabled, planId, reference])
}
