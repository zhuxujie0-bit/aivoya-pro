import type { Locale } from "./types"

// Every file under ./catalogs/*.ts is auto-merged here. Each one default-exports
// `defineMessages({ zh, en })`. This glob means a new per-area catalog is picked
// up just by existing — no edit to this file — so parallel translation work never
// collides on a shared catalog. Later duplicate keys would overwrite earlier ones;
// keep keys namespaced by area (e.g. "dashboard.title") to avoid that.
type CatalogModule = { default: { zh: Record<string, string>; en: Record<string, string> } }

// 注意这个 glob **不匹配子目录**：./catalogs/internal/ 下的文案属于内部运营后台，
// 不随客户应用打包下发（那些字符串会把内部功能的存在与细节透给每一个客户）。
// 内部应用在自己的入口用 registerCatalog 注入它们 —— 见 src/internal-main.tsx。
const modules = import.meta.glob<CatalogModule>("./catalogs/*.ts", { eager: true })

const zh: Record<string, string> = {}
const en: Record<string, string> = {}
for (const mod of Object.values(modules)) {
  Object.assign(zh, mod.default.zh)
  Object.assign(en, mod.default.en)
}

export const catalog: Record<Locale, Record<string, string>> = { zh, en }

/**
 * 并入一份不在自动 glob 范围内的文案（目前只有内部运营后台用）。
 *
 * 合并进的是 `catalog` 暴露的同两个对象，所以调用之后 translate 立刻能读到；
 * 必须在首次渲染之前调用，否则首帧会回退成 key 本身。
 */
export function registerCatalog(
  extra: Readonly<{ zh: Record<string, string>; en: Record<string, string> }>,
): void {
  Object.assign(zh, extra.zh)
  Object.assign(en, extra.en)
}
