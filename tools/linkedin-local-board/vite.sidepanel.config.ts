import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

/**
 * 浏览器原生侧边栏（方向一）的构建配置。
 *
 * 与 vite.panel.config.ts（内容脚本，必须是无 import/export 的 IIFE）不同：
 * sidepanel.html 是扩展自己的独立页面，浏览器按普通网页加载，可以正常用 ES module。
 *
 * 特意不用 Vite 的 html-entry 多页构建：html-entry 模式会把源 HTML 里的
 * `<script src="...tsx">` 就地重写成编译产物路径（因为这里的 outDir 和
 * edge-extension/sidepanel.html 的源码位置是同一个目录），第一次构建后
 * source html 就被替换成了指向 sidepanel.bundle.js 的静态引用，
 * 第二次构建再也读不到 .tsx 源码、增量改动不会被打进产物。
 * 实测验证过这个问题（改 sidepanel-entry.tsx 后二次构建产物没有变化）。
 *
 * 改用 lib 入口（和 vite.panel.config.ts 同一模式，只是 formats 换成 es）：
 * 直接把 .tsx 编译成一个固定文件名的 ES module 文件，edge-extension/sidepanel.html
 * 完全是手写的静态文件，构建全程不会碰它，脚本引用路径永远稳定。
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: false,
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'edge-extension',
    emptyOutDir: false,
    cssCodeSplit: false,
    lib: {
      entry: fileURLToPath(new URL('./src/panel/sidepanel-entry.tsx', import.meta.url)),
      formats: ['es'],
      fileName: () => 'sidepanel.bundle.js',
    },
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
})
