// Node 24 defines a lazy globalThis.localStorage accessor for the (still experimental) Web
// Storage API, but reading it without --localstorage-file just logs an ExperimentalWarning and
// resolves to undefined instead of throwing a clean "not defined" error. jsdom's own Storage
// implementation can't override that accessor once Node has installed it, so any test that
// touches window.localStorage (or the bare global) crashes with "Cannot read properties of
// undefined". This installs a minimal in-memory Storage on the jsdom window before each jsdom
// test file runs, so localStorage behaves the same regardless of which Node version runs the
// suite (CI or local) — no NODE_OPTIONS flags required.
const storageValues = new WeakMap<Storage, Map<string, string>>()

function valuesFor(storage: Storage): Map<string, string> {
  let values = storageValues.get(storage)
  if (!values) {
    values = new Map<string, string>()
    storageValues.set(storage, values)
  }
  return values
}

function installMemoryStoragePrototype(): void {
  // Keep the methods on Storage.prototype so tests can spy on the same methods that the
  // replacement objects call. Calling jsdom's native methods with an Object.create'd object
  // fails its internal-slot check, so the prototype methods provide the in-memory behavior too.
  Object.defineProperties(Storage.prototype, {
    length: {
      configurable: true,
      enumerable: true,
      get(this: Storage) {
        return valuesFor(this).size
      },
    },
    clear: {
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: Storage) {
        valuesFor(this).clear()
      },
    },
    getItem: {
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: Storage, key: string) {
        return valuesFor(this).get(key) ?? null
      },
    },
    key: {
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: Storage, index: number) {
        return Array.from(valuesFor(this).keys())[index] ?? null
      },
    },
    removeItem: {
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: Storage, key: string) {
        valuesFor(this).delete(key)
      },
    },
    setItem: {
      configurable: true,
      enumerable: true,
      writable: true,
      value(this: Storage, key: string, value: string) {
        valuesFor(this).set(key, String(value))
      },
    },
  })
}

function installMemoryStorage(propertyName: 'localStorage' | 'sessionStorage'): void {
  Object.defineProperty(globalThis, propertyName, {
    configurable: true,
    enumerable: true,
    value: Object.create(Storage.prototype) as Storage,
    writable: true,
  })
}

// Only jsdom test files define `window`; the default node environment (e.g.
// content-assets/client.test.ts) is left untouched so it keeps relying on an explicit
// MemoryStorage double or on `localStorage` being genuinely absent.
if (typeof window !== 'undefined') {
  installMemoryStoragePrototype()
  installMemoryStorage('localStorage')
  installMemoryStorage('sessionStorage')
}

// 跨路由存活的资源缓存（src/lib/cache/resource-cache.ts）活在模块作用域里，同一个测试文件的
// 各个用例天然共享它。不在每个用例前清掉的话，前一个用例写进去的数据会让后一个用例首帧就
// "已经有内容"，而且因为缓存仍在新鲜期内，它配好的 mock 压根不会被调用——失败信息会表现为
// "找不到某段文案"，离真正的原因很远。放在全局 setup 里做，比指望每个测试文件自己记得清可靠。
import { beforeEach } from 'vitest'
import { invalidateResourceCache } from './src/lib/cache/resource-cache'

beforeEach(() => { invalidateResourceCache() })
