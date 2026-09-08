import type { Locale } from "./types"

// Every file under ./catalogs/*.ts is auto-merged here. Each one default-exports
// `defineMessages({ zh, en })`. This glob means a new per-area catalog is picked
// up just by existing — no edit to this file — so parallel translation work never
// collides on a shared catalog. Later duplicate keys would overwrite earlier ones;
// keep keys namespaced by area (e.g. "dashboard.title") to avoid that.
type CatalogModule = { default: { zh: Record<string, string>; en: Record<string, string> } }

const modules = import.meta.glob<CatalogModule>("./catalogs/*.ts", { eager: true })

const zh: Record<string, string> = {}
const en: Record<string, string> = {}
for (const mod of Object.values(modules)) {
  Object.assign(zh, mod.default.zh)
  Object.assign(en, mod.default.en)
}

export const catalog: Record<Locale, Record<string, string>> = { zh, en }
