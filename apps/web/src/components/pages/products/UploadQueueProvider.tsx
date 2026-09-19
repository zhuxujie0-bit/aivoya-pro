import { useMemo, useRef, useState, type ReactNode } from 'react'
import { UploadQueueContext, type UploadQueueStore } from './upload-queue-store'

/**
 * 把上传/解析队列挂在应用层，让它活得比页面久。
 *
 * 详细缘由见 upload-queue-store.ts：解析在后端跑，切板块不会中断它，
 * 丢的只是前端的可见性。状态提到这里之后，轮询闭包在页面卸载后照样能写进来，
 * 回到产品资料库时进度还在，右下角的常驻浮层也能一直显示。
 */
export function UploadQueueProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<readonly unknown[]>([])
  // 应用级存活标记：只要工作台还开着就是 true，页面来回切不影响。
  const alive = useRef(true)

  const value = useMemo<UploadQueueStore<unknown>>(
    () => ({
      items,
      setItems: (update) => setItems((current) => update(current)),
      alive,
    }),
    [items],
  )

  return <UploadQueueContext.Provider value={value}>{children}</UploadQueueContext.Provider>
}
