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
