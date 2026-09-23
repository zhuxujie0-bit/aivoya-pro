/**
 * `public/` 里静态文件（logo、抓娃娃机的玩偶图）的运行时地址。
 *
 * 为什么不直接写 `./logo-light.svg` 或用 `import.meta.env.BASE_URL`：
 * 两个应用部署在不同深度——客户应用在 `/system/`，内部运营后台在 `/system/internal/`——
 * 而 public 文件只有一份，在 `/system/` 下。
 *
 * - JSX 里写死的 `./logo-light.svg` 是运行时字符串，按**当前页面地址**解析。
 *   在内部后台里它变成 `/system/internal/logo-light.svg`，那里没有文件，
 *   nginx 的 SPA 兜底回一个 HTML 页面，于是 logo 显示成破图。
 * - `import.meta.env.BASE_URL` 本该解决这件事，但 Vite 会把**相对 base 统一归一成 `./`**：
 *   vite.internal.config.ts 明明写的是 `base: '../'`，产物里编译出来的却是 `./toys/`
 *   （已在线上产物中核实），抓娃娃机的玩偶和目标图因此全部 404。
 *
 * 所以这里用一个我们自己控制的常量：客户应用不设，默认 `./`；
 * 内部后台在 vite.internal.config.ts 里用 define 注入 `../`。
 */
const PUBLIC_ASSET_BASE: string = import.meta.env.VITE_PUBLIC_ASSET_BASE || './'

export function publicAsset(file: string): string {
  return `${PUBLIC_ASSET_BASE}${file.replace(/^\/+/u, '')}`
}
