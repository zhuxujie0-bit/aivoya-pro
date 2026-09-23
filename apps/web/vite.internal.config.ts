import path from 'path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { cloudflareRocketLoaderOptOut } from './cloudflare-rocket-loader-opt-out'
import { playcaptchaAssetBase } from './playcaptcha-asset-base'

/**
 * 内部运营后台的构建配置——与客户应用（vite.config.ts）**分开构建**，但产物落在客户产物的
 * `dist/internal/` 子目录里。
 *
 * 为什么是子目录而不是独立的 dist-internal：这样**不需要动 nginx 一行**。现有的
 * `location ^~ /system/` 已经 alias 到 apps/web/dist/ 并带 `try_files $uri $uri/` +
 * `index index.html`，于是 /system/internal/ 自然命中 dist/internal/index.html。
 * 独立子域（admin.szyqai.com）才是 OWASP 建议的目标形态，但它需要 DNS 记录、TLS 证书和
 * nginx server 块——这些成本正是当初把两个界面混在一起的原因。先用零运维成本的方式把
 * **应用级**隔离做实（独立 bundle、独立会话、独立登录端点），网络级隔离等运维条件具备再上。
 *
 * 入口写成 internal/index.html 而不是 internal.html，也是为了这一点：Vite 的产物路径沿用
 * 入口相对 root 的路径，所以只有这样才会生成 `dist/internal/index.html`，
 * 让 nginx 的 `index index.html` 命中；若产出 internal.html，访问 /system/internal/ 会 403。
 *
 * emptyOutDir 必须是 false：outDir 与客户应用同为 dist/，清空会把先构建好的客户产物删掉。
 * package.json 的 build 因此固定为「先客户、后内部」的顺序。
 *
 * base 用 '../'：产物在 dist/internal/ 下，而 public 资源（logo、ClawCaptcha 的 toys）由
 * 客户构建产出在 dist/ 根，共用同一份而不是复制两遍。
 *
 * **但 base 管不到运行时拼出来的地址。** Vite 会把相对 base 归一成 `./` 再写进
 * `import.meta.env.BASE_URL`，JSX 里写死的 `./logo-light.svg` 更是完全不经过它——
 * 两者在内部后台里都按 `/system/internal/` 解析，logo 和抓娃娃机的玩偶图全部破图（线上实测）。
 * 所以另用 define 注入 VITE_PUBLIC_ASSET_BASE，由 src/lib/public-asset.ts 统一取用。
 *
 * 插件与客户构建（vite.config.ts）保持对齐：
 *   - cloudflareRocketLoaderOptOut：此前内部后台漏了它，脚本的 type="module" 一直在被
 *     Cloudflare 改写（线上实测），能显示只是 Rocket Loader 的加载器恰好又执行了它——
 *     客户应用就是被同一机制白屏的。
 *   - playcaptchaAssetBase：修正库里写死的 /playcaptcha.svg。
 */
export default defineConfig({
  root: __dirname,
  base: '../',
  define: {
    'import.meta.env.VITE_PUBLIC_ASSET_BASE': JSON.stringify('../'),
  },
  plugins: [playcaptchaAssetBase(), react(), viteSingleFile(), cloudflareRocketLoaderOptOut()],
  publicDir: false,
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'internal/index.html'),
    },
  },
})
