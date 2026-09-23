import type { Plugin } from 'vite'

/**
 * 修正 playcaptcha 库里写死的绝对路径 `/playcaptcha.svg`。
 *
 * 抓娃娃机的「?」帮助面板里有一张图标，库里写的是 `<img src="/playcaptcha.svg">`——
 * **站点根目录**。而我们的应用都挂在 `/system/` 之下，站点根是官网（另一个仓库），
 * 那里没有这个文件，请求落到官网的 SPA 兜底、回一个 HTML 页面，于是图标是破图。
 * 客户登录页和内部后台都中招，只是要点开「?」才看得见。
 *
 * 库本身已经有 `assetBase` 这个参数（我们传的是 `<public 根>/toys/`），只是这一处没用它。
 * 这里在构建期把那一处改成 `assetBase + "../playcaptcha.svg"`：
 *   客户应用 assetBase = "./toys/"  → "./toys/../playcaptcha.svg"  → /system/playcaptcha.svg
 *   内部后台 assetBase = "../toys/" → "../toys/../playcaptcha.svg" → /system/playcaptcha.svg
 * 与玩偶图共用同一个基准，两边部署深度不同也都能对上。
 *
 * **找不到要改的那段就让构建失败**，而不是静默放过：库升级后写法一变，
 * 与其悄悄退回破图，不如在构建时就有人看到。已核对 playcaptcha@0.1.0：
 * 该字面量全文仅一处，位于 ClawCaptcha 函数体内（assetBase 在作用域中）。
 */

const BROKEN = 'src: "/playcaptcha.svg"'
const FIXED = 'src: assetBase + "../playcaptcha.svg"'

export function rewritePlaycaptchaAssetBase(code: string): string {
  if (!code.includes(BROKEN)) {
    throw new Error(
      'playcaptcha 的 /playcaptcha.svg 写法已变化，构建期修正没有生效——请核对库版本后更新 playcaptcha-asset-base.ts',
    )
  }
  return code.replace(BROKEN, FIXED)
}

function isPlaycaptchaEntry(id: string): boolean {
  return /[\\/]node_modules[\\/]playcaptcha[\\/]dist[\\/]index\.js(?:\?|$)/u.test(id)
}

export function playcaptchaAssetBase(): Plugin {
  return {
    name: 'aivoya-playcaptcha-asset-base',
    // 必须先于 esbuild/react 插件处理原始源码：它们会改写 JSX 调用的格式，匹配串就对不上了。
    enforce: 'pre',
    transform(code, id) {
      if (!isPlaycaptchaEntry(id)) return null
      return { code: rewritePlaycaptchaAssetBase(code), map: null }
    },
  }
}
