/**
 * 页面脚本依赖的最小 DOM 契约。
 *
 * 为什么不用 TypeScript 自带的 `lib.dom`：那会把整个 DOM 类型灌进**主进程**的编译
 * 程序里——`fetch` 会被 DOM 版本顶掉（app.ts 上传图片时传 Buffer 立刻报错），
 * 更糟的是主进程里写 `document.querySelector` 也能通过类型检查，运行时才炸。
 *
 * 显式声明还有个好处：这就是页面侧真正用到的全部 DOM 面，一眼看得完。
 * 需要新能力时在这里加一行，而不是默默依赖一个几万行的全局 lib。
 *
 * jsdom 的 `Document` / `Element` 结构上满足这些接口，单测里 cast 一下即可。
 */

export interface PageNode {
  readonly textContent: string | null
  /** jsdom 不实现 innerText，页面里才有——取值处一律要有 textContent 回退。 */
  readonly innerText?: string | undefined
}

export interface PageElement extends PageNode {
  getAttribute(name: string): string | null
  matches(selectors: string): boolean
  querySelector(selectors: string): PageElement | null
  querySelectorAll(selectors: string): Iterable<PageElement>
  /** 从锚点回溯到整张结果卡片，才能读到卡片上的电话/地址/类目 */
  closest(selectors: string): PageElement | null
  readonly parentElement: PageElement | null
  click(): void
  scrollBy(options: { top: number; behavior: 'auto' | 'smooth' }): void
  /** `<a>` 解析后的绝对地址；非锚点元素为 undefined */
  readonly href?: string | undefined
  /** `<input>` 的 name，用来认 Lens 的 encoded_image 上传字段 */
  readonly name?: string | undefined
}

export interface PageDocument {
  readonly title: string
  readonly body: PageElement | null
  readonly location: { readonly href: string }
  readonly defaultView: { scrollBy(options: { top: number; behavior: 'auto' | 'smooth' }): void } | null
  querySelector(selectors: string): PageElement | null
  querySelectorAll(selectors: string): Iterable<PageElement>
}
