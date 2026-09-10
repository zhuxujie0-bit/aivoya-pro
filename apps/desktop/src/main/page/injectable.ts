import type { PageHelpers } from './common.js'
import { pageHelpers } from './common.js'
import type { PageDocument } from './dom-types.js'

/**
 * 页面侧提取器的注入机制。
 *
 * 背景：这些逻辑原本是 browser-host.ts 里 4 段转义模板字符串，正则要写成 `\\/`、`\\r\\n`，
 * ESLint 和 tsc 都管不着、无法单测、无法贴进浏览器 console 调试。一个 `text()` helper
 * 同时服务「取公司名要首行」和「取整页正文要全文」两种互斥用途，最终把 visibleText
 * 压成了一行，验证码页再也识别不出来——这就是那种写法的代价。
 *
 * 现在页面侧写成**普通 TS 纯函数**，靠 fn.toString() 序列化后注入页面执行。
 *
 * 硬约束（page-scripts.test.ts 逐条守着）：
 *   1. 入口函数必须**自包含**：只能用自己的参数、自己的局部声明，以及 `helpers`。
 *      绝不能引用其它模块的函数——打包器和 vitest 的 SSR 变换会把跨模块引用改写成
 *      `__vite_ssr_import_0__.xxx`，注入页面后就是 ReferenceError。
 *      共用逻辑一律走 `helpers`（它作为参数传进去，不是 import）。
 *   2. 返回值必须可 JSON 序列化 —— executeJavaScript 走结构化克隆。
 *      （唯一例外是 file-input，它要把元素本体交给 CDP 取 objectId。）
 */

export interface PageScript<T> {
  /** 入口函数：(document, helpers, ...序列化参数) */
  readonly entry: (document: PageDocument, helpers: PageHelpers, ...args: never[]) => T
}

/** 组装成可交给 webContents.executeJavaScript 的表达式；额外参数会被 JSON 序列化。 */
export function buildInjectable<T>(script: PageScript<T>, ...args: readonly unknown[]): string {
  const extra = args.map((value) => `, ${JSON.stringify(value)}`).join('')
  return [
    '(() => {',
    pageHelpers.toString(),
    script.entry.toString(),
    `return ${script.entry.name}(document, pageHelpers()${extra})`,
    '})()',
  ].join('\n')
}
