import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

/**
 * 浏览器扩展面板的构建配置。
 *
 * MV3 内容脚本不支持 ES module，必须打成单文件 IIFE，React 一并内联。
 * CSS 通过 ?inline 进入 JS 字符串，由挂载逻辑注入 Shadow Root，
 * 不产出独立 CSS 文件，避免样式泄漏到 LinkedIn 页面。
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
      entry: fileURLToPath(new URL('./src/panel/extension-entry.tsx', import.meta.url)),
      formats: ['iife'],
      name: 'AivoyaPanel',
      fileName: () => 'panel.bundle.js',
    },
    rollupOptions: {
      output: { extend: true, inlineDynamicImports: true },
    },
  },
})
