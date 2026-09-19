import { createContext, useContext, type MutableRefObject } from 'react'

/**
 * 上传/解析队列的存放处，挂在应用层而不是页面里。
 *
 * 此前队列 state 和轮询守卫都在 UploadPanel 内部：切到别的板块，面板一卸载，
 * `mounted.current` 变 false，所有 poll 一进来就 return，队列也随组件销毁——
 * 回到产品资料库进度就没了。而解析其实跑在后端（ParseJob：ACCEPTED/QUEUED/RUNNING），
 * 前端只是轮询，人离开根本不影响它跑完，丢的只是「看得见」。
 *
 * 所以把状态和存活标记提到这里：setTimeout 里的轮询闭包不会因为组件卸载而消失，
 * 只要它写的是这份应用级 state、守卫的是应用级 alive，跨板块来回切都能接着更新。
 * 这样就不必为了留住进度去禁止用户离开——Google Drive、Dropbox、Figma 都是这么做的。
 */
export interface UploadQueueStore<Item> {
  readonly items: readonly Item[]
  readonly setItems: (update: (current: readonly Item[]) => readonly Item[]) => void
  /** 应用级存活标记，供轮询判断是否还该继续写状态。 */
  readonly alive: MutableRefObject<boolean>
}

// 队列项的具体形状定义在 UploadPanel 里，这里不重复一份，用泛型接住。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const UploadQueueContext = createContext<UploadQueueStore<any> | null>(null)

export function useUploadQueueStore<Item>(): UploadQueueStore<Item> | null {
  return useContext(UploadQueueContext) as UploadQueueStore<Item> | null
}
