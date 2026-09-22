import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

/**
 * 内部运营后台的构建配置——与客户应用（vite.config.ts）**分开构建、分开产出**。
 *
 * 为什么不是同一次构建的第二个入口：客户应用用 vite-plugin-singlefile 把 JS/CSS 全部内联进
 * 单个 HTML（见 vite.config.ts 的注释，为的是消除子路径下静态资源 404 白屏），而 singlefile
 * 面向单入口；两个应用各自独立构建，既保住那个既有决定，也让两边的依赖、体积、发布节奏
 * 彻底解耦——内部后台以后长大，不会再拖慢客户首屏。
 *
 * 更重要的是攻击面：运营后台能跨租户读全部客户的套餐与支付记录（服务端用 BYPASSRLS 角色），
 * 这部分代码没有任何理由下发到客户的浏览器里。拆开之后，客户 bundle 里不再包含它。
 *
 * 产出目录 dist-internal/ 与客户的 dist/ 平级，部署侧各自映射到自己的入口
 * （先按路径隔离，子域就绪后改 nginx 即可，前端无需再动）——见 website/deploy/。
 */
export default defineConfig({
  root: __dirname,
  // 与客户应用同样的相对 base：产物要能在任意子路径（/internal/ 或将来的子域根）下打开。
  base: './',
  plugins: [react(), viteSingleFile()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  build: {
    outDir: 'dist-internal',
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'internal.html'),
    },
  },
})
