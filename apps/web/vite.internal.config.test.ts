import type { Plugin, UserConfig } from 'vite'
import { describe, expect, it } from 'vitest'
import internalConfig from './vite.internal.config'

/**
 * 内部运营后台构建配置的契约。
 *
 * 它部署在 /system/internal/，比客户应用深一层，而 public 文件只在 /system/ 有一份。
 * 下面几条对应的都是线上真实出过的问题：logo 破图、抓娃娃机玩偶与目标图全部破图、
 * 脚本被 Cloudflare Rocket Loader 改写。
 */
const config = internalConfig as UserConfig
const pluginNames = (config.plugins ?? []).flat().map((plugin) => (plugin as Plugin).name)

describe('内部运营后台的构建配置', () => {
  it('public 资源基准注入为 ../——不能依赖 BASE_URL，Vite 会把相对 base 归一成 ./', () => {
    expect(config.define?.['import.meta.env.VITE_PUBLIC_ASSET_BASE']).toBe(JSON.stringify('../'))
  })

  it('这个基准从内部后台的页面地址解析回 /system/，与 public 文件的真实位置一致', () => {
    const base = JSON.parse(String(config.define?.['import.meta.env.VITE_PUBLIC_ASSET_BASE'])) as string
    const page = 'https://aivoya.szyqai.com/system/internal/#/login'
    expect(new URL(`${base}logo-light.svg`, page).pathname).toBe('/system/logo-light.svg')
    expect(new URL(`${base}toys/fox.png`, page).pathname).toBe('/system/toys/fox.png')
  })

  it('与客户构建一样挡住 Rocket Loader——漏掉它，脚本的 type="module" 会被 Cloudflare 改写', () => {
    expect(pluginNames).toContain('aivoya-cloudflare-rocket-loader-opt-out')
  })

  it('修正 playcaptcha 写死的 /playcaptcha.svg', () => {
    expect(pluginNames).toContain('aivoya-playcaptcha-asset-base')
  })
})
