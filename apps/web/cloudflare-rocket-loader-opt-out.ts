import type { Plugin } from 'vite'

/**
 * 让 Cloudflare Rocket Loader 放过我们的脚本标签。
 *
 * **这修的是一次全站白屏。** Rocket Loader 开启后，Cloudflare 会在回源响应里改写每一个
 * `<script>`：把 `type="module"` 换成 `type="<随机前缀>-module"`，再注入它自己的加载器
 * 在「合适的时机」把这些脚本放回去执行。对普通脚本这套大多能work，但我们的产物是
 * `vite-plugin-singlefile` 打出来的**单文件 ES module**——整个 React 应用内联在一个
 * `<script type="module">` 里。type 一旦被改写成浏览器不认识的值，这段脚本就**根本不会执行**，
 * `<div id="root">` 永远是空的，用户看到的就是一片白。
 *
 * 实测（2026-09-23 生产）：
 *   本地构建产物  `<script type="module" crossorigin ...>`      ← 正确
 *   线上返回      `<script type="7f5ae27b...-module" crossorigin ...>`  ← 被改写，全站白屏
 *   线上 `type="module"` 出现次数：0。主站 `/` 与 `/system/` 同时中招。
 *
 * `data-cfasync="false"` 是 Cloudflare 官方的跳过标记，带上它 Rocket Loader 就不碰这个标签。
 *
 * **为什么放在代码里而不是去面板关掉它**：面板设置是站点级的、可以被任何有权限的人改回，
 * 而且新增域名可能默认带上。把豁免写进构建产物，是这条链路上唯一我们自己能保证的一环。
 * 两者不冲突——面板那边也应该关掉，但不该是唯一的防线。
 */

/** 给每个还没有 data-cfasync 的 script 标签加上豁免标记。幂等。 */
export function optOutScriptsFromRocketLoader(html: string): string {
  return html.replace(/<script(?![^>]*\bdata-cfasync\s*=)/gu, '<script data-cfasync="false"')
}

export function cloudflareRocketLoaderOptOut(): Plugin {
  return {
    name: 'aivoya-cloudflare-rocket-loader-opt-out',
    transformIndexHtml: {
      order: 'post',
      handler: optOutScriptsFromRocketLoader,
    },
  }
}

/**
 * **不要把这个逻辑挪到 JS 内联之后。**
 *
 * `viteSingleFile` 走的是 `generateBundle` 钩子，而这里是 `transformIndexHtml`——
 * 后者在构建流程里必然早于前者。所以我们拿到的始终是**还没内联 JS 的干净 HTML**，
 * 里面只有真实的 `<script src=...>` 标签；内联完成后 singlefile 会原样保留我们加的属性
 * （已实测：产物里是 `<script data-cfasync="false" type="module" crossorigin>`）。
 *
 * 这个顺序不是巧合，是必须的。内联之后的 HTML 里有 4.4 MB 的 JS，其中包含 React 自己的
 * `S.innerHTML="<script><\/script>"` 和几条 `"Cannot render a <script> ..."` 错误文案——
 * 全文正则替换会把这些**字符串字面量**也改掉，`"<script>"` 变成
 * `"<script data-cfasync="false">"`，引号直接冲突，产出语法错误的 JS，白屏从一种变成另一种。
 */
