import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { playcaptchaAssetBase, rewritePlaycaptchaAssetBase } from './playcaptcha-asset-base'

/**
 * 这个插件在构建期改写第三方库的源码，所以守的重点是两件事：
 * 改对了地方；库一旦升级、写法变了，构建必须失败，而不是悄悄退回破图。
 */
describe('playcaptcha 写死路径的构建期修正', () => {
  it('对**当前安装的真实库文件**生效，且全文只改那一处', () => {
    // 用真实文件而不是手写片段：库升级改了写法，这条会第一个变红。
    // 该包只声明了 ESM 的 exports，require.resolve 找不到它；按 workspace 的两处可能位置直接取。
    const candidates = [
      path.resolve(__dirname, 'node_modules/playcaptcha/dist/index.js'),
      path.resolve(__dirname, '../../node_modules/playcaptcha/dist/index.js'),
    ]
    const entry = candidates.find((file) => existsSync(file))
    expect(entry, 'playcaptcha 未安装或目录结构已变化').toBeTruthy()
    const source = readFileSync(entry!, 'utf8')

    const fixed = rewritePlaycaptchaAssetBase(source)

    expect(fixed).not.toContain('"/playcaptcha.svg"')
    expect(fixed.split('assetBase + "../playcaptcha.svg"')).toHaveLength(2)
  })

  it('改写后的地址在两个应用里都解析到 /system/playcaptcha.svg', () => {
    // assetBase 就是我们传给 ClawCaptcha 的 `<public 根>/toys/`。
    const resolve = (assetBase: string, page: string) =>
      new URL(`${assetBase}../playcaptcha.svg`, page).pathname
    expect(resolve('./toys/', 'https://aivoya.szyqai.com/system/#/login')).toBe('/system/playcaptcha.svg')
    expect(resolve('../toys/', 'https://aivoya.szyqai.com/system/internal/#/login')).toBe('/system/playcaptcha.svg')
  })

  it('找不到要改的写法时让构建失败，而不是静默放过', () => {
    expect(() => rewritePlaycaptchaAssetBase('export const x = 1')).toThrow(/写法已变化/u)
  })

  it('只处理 playcaptcha 的入口文件，其余模块原样放过', () => {
    const plugin = playcaptchaAssetBase()
    const transform = plugin.transform as (code: string, id: string) => unknown
    expect(transform.call({}, 'src: "/playcaptcha.svg"', '/repo/src/pages/Login.tsx')).toBeNull()
    expect(transform.call({}, 'x', '/repo/node_modules/other-lib/dist/index.js')).toBeNull()
    expect(transform.call({}, 'src: "/playcaptcha.svg"', '/repo/node_modules/playcaptcha/dist/index.js'))
      .toMatchObject({ code: 'src: assetBase + "../playcaptcha.svg"' })
  })
})
