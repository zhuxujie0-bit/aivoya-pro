import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

async function text(root, relativePath) {
  return readFile(path.join(root, relativePath), 'utf8')
}

export async function verifyWebContract(root) {
  const errors = []
  const files = await Promise.all([
    text(root, 'apps/web/vite.config.ts'),
    text(root, 'apps/web/src/main.tsx'),
    text(root, 'apps/web/src/App.tsx'),
    text(root, 'apps/web/package.json'),
  ]).catch(() => null)
  if (!files) return ['apps/web is incomplete']

  const [viteConfig, main, app, manifest] = files
  if (!viteConfig.includes("base: './'")) errors.push("Vite base must remain './'")
  if (!viteConfig.replace(/\s+/gu, ' ').includes('plugins: [ playcaptchaAssetBase(), inspectAttr(), react(), viteSingleFile(), cloudflareRocketLoaderOptOut(), buyerIntelligenceApiPlugin(env, mode, command), ]')) {
    errors.push('Vite plugin order changed')
  }
  if (!viteConfig.includes('port: 3344')) errors.push('Web port must be 3344')
  if (!viteConfig.includes('strictPort: true')) errors.push('Web strictPort must be enabled')
  if (!main.includes('<HashRouter>')) errors.push('HashRouter is missing')
  for (const route of ['products', 'content', 'search', 'leads', 'campaigns', 'inbox', 'analytics', 'agents', 'settings']) {
    if (!app.includes(`path="${route}`)) errors.push(`Missing route ${route}`)
  }
  if (JSON.parse(manifest).name !== '@aivoya/web') errors.push('Web workspace name is incorrect')
  return errors
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const errors = await verifyWebContract(process.cwd())
  if (errors.length) throw new Error(errors.join('\n'))
  process.stdout.write('Web migration contract OK\n')
}
