import { describe, expect, it } from 'vitest'
import { optOutScriptsFromRocketLoader } from './cloudflare-rocket-loader-opt-out'

/**
 * 这组用例守的是一次**全站白屏**：Cloudflare Rocket Loader 把
 * `type="module"` 改写成 `type="<随机前缀>-module"`，浏览器不认识这个 type，
 * 于是内联着整个 React 应用的那段脚本根本不执行，`<div id="root">` 永远是空的。
 */
describe('Rocket Loader 豁免标记', () => {
  it('给承载应用的 module 脚本打上豁免——这正是白屏的那一个', () => {
    const html = '<script type="module" crossorigin>const app = 1</script>'
    expect(optOutScriptsFromRocketLoader(html)).toBe(
      '<script data-cfasync="false" type="module" crossorigin>const app = 1</script>',
    )
  })

  it('页面里每个 script 都要标记，漏一个就可能漏掉真正的入口', () => {
    const html = '<script src="a.js"></script><script type="module">x</script>'
    const result = optOutScriptsFromRocketLoader(html)
    expect(result.match(/data-cfasync="false"/gu)).toHaveLength(2)
  })

  it('幂等：重复处理不会叠加属性', () => {
    // 构建链路上可能被多次 transform；叠成 data-cfasync 两遍会产出非法 HTML。
    const once = optOutScriptsFromRocketLoader('<script type="module">x</script>')
    expect(optOutScriptsFromRocketLoader(once)).toBe(once)
  })

  it('已经手写了 data-cfasync 的标签保持原样，不被覆盖', () => {
    const html = '<script data-cfasync="true" src="a.js"></script>'
    expect(optOutScriptsFromRocketLoader(html)).toBe(html)
  })

  it('不碰 script 以外的标签', () => {
    // 早期实现如果正则写松，会把 <link>/<style> 也改掉，产出无效属性。
    const html = '<link rel="stylesheet" href="a.css"><style>.a{}</style><div>script</div>'
    expect(optOutScriptsFromRocketLoader(html)).toBe(html)
  })

  /**
   * 这条守的是**调用时机**，不是函数本身。
   *
   * 本插件挂在 transformIndexHtml（早于 viteSingleFile 的 generateBundle），拿到的永远是
   * 还没内联 JS 的干净 HTML。若有人把它改到内联之后跑，下面这段就是会被破坏的真实代码——
   * React 内部有 `S.innerHTML="<script><\/script>"`，全文替换会让引号冲突、产出语法错误的 JS。
   *
   * 用例本身证明函数对这种输入是「会改的」，以此说明**顺序是正确性的一部分**，
   * 不能靠函数自己兜底。
   */
  it('作为边界记录：对内联 JS 全文跑会破坏字符串字面量——所以必须在内联前调用', () => {
    const inlinedJs = '<script type="module">var a="<script><\\/script>"</script>'
    const result = optOutScriptsFromRocketLoader(inlinedJs)
    // 两处都被改了：第二处在 JS 字符串内部，属于误伤。
    expect(result.match(/data-cfasync="false"/gu)).toHaveLength(2)
    expect(result).toContain('var a="<script data-cfasync="false">')
  })
})
