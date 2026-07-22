import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'
import { viteSingleFile } from 'vite-plugin-singlefile'

// https://vite.dev/config/
export default defineConfig({
  // 相对 base + 单文件内联：预览/下载场景在任意子路径（甚至无末尾斜杠）下都能加载，
  // JS/CSS 全部内联进 index.html，彻底消除静态资源 404 白屏风险。
  base: './',
  plugins: [inspectAttr(), react(), viteSingleFile()],
  server: {
    host: '127.0.0.1',
    port: 3344,
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
