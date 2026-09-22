import { registerCatalog } from './catalog'
import adminMessages from './catalogs/internal/admin'

/**
 * 副作用导入：把内部运营后台的文案并进全局 catalog。
 *
 * 放在 catalogs/ **之外**：check-interface-copy 会要求 catalogs/ 下每个文件都导出字面量文案表，
 * 而这里是一段注册逻辑而非文案本身，留在那个目录里会让双语校验一直红着。
 *
 * 放在这里、由**用到这些文案的组件**各自导入，而不是只在 src/internal-main.tsx 那个入口做一次
 * ——入口注册看着更整洁，但任何直接渲染内部组件的测试都会拿不到文案（文案静默回退成 key，
 * 测试报的是「找不到某个标签」这种离根因很远的错）。组件旁边注册则无论从哪里进来都成立。
 *
 * 重复导入是安全的：ES 模块只求值一次，而 registerCatalog 本身也是幂等的 Object.assign。
 * 客户应用不导入任何内部组件，所以这份文案照样不会进客户 bundle —— 这正是拆分的目的。
 */
registerCatalog(adminMessages)
