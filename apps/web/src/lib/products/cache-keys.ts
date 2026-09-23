/**
 * 产品列表在跨路由缓存（lib/cache/resource-cache）里的键，值是 `ProductView[]`。
 * 产品资料库页写入它；「生成内容资产」弹窗读它来首帧就有产品可选，不必再等一次网络往返。
 *
 * 单独成文件而不是放进 lib/products/client：十来个测试会整块 mock 那个模块，
 * 常量放在里面就会在测试里变成 undefined。
 */
export const PRODUCTS_LIST_CACHE_KEY = 'products:list'
