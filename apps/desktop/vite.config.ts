import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  base: './',
  plugins: [react()],
  // 与 apps/web 一致的 @/ 别名：从 web 复制过来的 shadcn 组件里的 `@/lib/utils`
  // 才能原样工作，不必逐个文件改导入路径（shadcn 的设计就是复制而非依赖）。
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src/renderer', import.meta.url)) },
  },
  server: { host: '127.0.0.1', port: 3366, strictPort: true },
  build: { outDir: 'dist/renderer', emptyOutDir: true },
  test: { exclude: [...configDefaults.exclude, 'tests/e2e/**'] },
})
