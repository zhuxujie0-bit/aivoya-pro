import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', port: 3366, strictPort: true },
  build: { outDir: 'dist/renderer', emptyOutDir: true },
  test: { exclude: [...configDefaults.exclude, 'tests/e2e/**'] },
})
