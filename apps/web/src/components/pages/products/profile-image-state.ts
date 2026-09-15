import type { ProductProfileImageState } from '@/lib/products/client'

/**
 * AI 生成的产品头像 / 档案封面图在界面上的状态。
 * 'ready' 才有 url；'pending'/'failed' 都不带图，交给对应状态渲染。
 *
 * pending 带 `startedAt`（服务端 `updatedAt`，即本次生成开始的时刻）——环按它推进。
 * 它是可选的：读不到时环退回不定态（只转不填），绝不拿本地时间伪造一个起点。
 *
 * 单独成文件而不是跟组件放一起：`react-refresh/only-export-components` 要求
 * 组件文件只导出组件，否则热更新会整页刷新。
 */
export type GeneratedImageState =
  | { readonly status: 'ready'; readonly url: string }
  | { readonly status: 'pending'; readonly startedAt?: string }
  | { readonly status: 'failed' }

/**
 * 接口返回的素材状态 → 组件吃的显示状态。
 *
 * 'empty'（从没生成过）映射成 undefined：那是中性占位，既不该转圈也不该报错。
 * pending 的 `startedAt` 原样带过来——它是环唯一的真实输入。
 */
export function generatedImageFromState(state: ProductProfileImageState): GeneratedImageState | undefined {
  if (state.status === 'ready') return { status: 'ready', url: state.contentPath }
  if (state.status === 'pending') return { status: 'pending', ...(state.startedAt ? { startedAt: state.startedAt } : {}) }
  if (state.status === 'failed') return { status: 'failed' }
  return undefined
}

/**
 * 「这个产品的出图任务刚被受理」。
 *
 * ## 为什么非要有这个事件
 *
 * 轮询只能覆盖「已经在生成中」，覆盖不了「还没开始生成」——这是第一版修复漏掉的缺口，
 * 也是真机上"还是看不到环、刷新才有图"的真正原因：
 *
 * 用户停在产品资料库页面上传资料时，卡片是在**解析开始前**挂载的。那一刻服务端还没有
 * 任何图片行，读回来是 `empty`；`empty` 不是 pending，轮询当场就停了。十几秒后解析完成、
 * 出图才真正开始——而卡片早就不看了，于是一直停在空占位，只有刷新页面才会重新读。
 *
 * `empty` 不能无脑接着轮询：一个从没传过资料的产品永远是 `empty`，那会变成一条
 * 打不完的常驻请求。所以用事件精确触发——出图请求被服务端受理之后才广播，
 * 此时 claimInitial 已经建好行，收到事件再读必定读到 `pending`，不存在竞态。
 *
 * 用 window 事件而不是把状态提到页面级：上传浮层和产品卡片之间没有父子关系，
 * 页面里也没有全局 store，这是项目里既有的做法（见 `aivoya:product-created`）。
 */
export const PRODUCT_PROFILE_IMAGES_STARTED_EVENT = 'aivoya:product-profile-images-started'

export function notifyProductProfileImagesStarted(productId: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(PRODUCT_PROFILE_IMAGES_STARTED_EVENT, { detail: { productId } }))
}

/** 从事件里取出 productId；不是我们发的事件就返回 undefined。 */
export function productIdFromProfileImagesEvent(event: Event): string | undefined {
  const detail = (event as CustomEvent<{ productId?: unknown }>).detail
  return typeof detail?.productId === 'string' ? detail.productId : undefined
}
