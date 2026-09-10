import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const config = await readFile(resolve(root, 'website/deploy/aivoya.nginx.conf'), 'utf8')
const includedConfig = await readFile(resolve(root, 'website/deploy/aivoya-unibox.nginx.conf'), 'utf8')

test('the public server accepts a 60 MiB file plus base64 JSON overhead', () => {
  assert.match(config, /^\s*client_max_body_size 84m;$/m)
})

test('API proxy overwrites client forwarding identity with the adjacent socket peer', () => {
  const match = config.match(/location \/api\/ \{([\s\S]*?)\n    \}/)
  assert.ok(match, 'missing /api/ location')
  assert.match(match[1], /proxy_set_header X-Forwarded-For \$remote_addr;/)
  assert.doesNotMatch(match[1], /\$proxy_add_x_forwarded_for/)
})

test('the included legacy location cannot capture formal password login', () => {
  const locationMatch = includedConfig.match(/^location ~ ([^\{]+)\{/m)
  assert.ok(locationMatch, 'missing included location regex')
  const includedLocation = new RegExp(locationMatch[1].trim())
  assert.equal(includedLocation.test('/api/v1/auth/login'), false)
  assert.match(includedConfig, /proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;/)
})

test('desktop lead import routes bypass the legacy web backend', () => {
  const locationMatch = includedConfig.match(/^location ~ ([^\{]+)\{/m)
  assert.ok(locationMatch, 'missing included location regex')
  const includedLocation = new RegExp(locationMatch[1].trim())
  // 桌面端导入预览/提交由 apps/api（3355）实现，不能被旧 web（3344）捕获。
  assert.equal(includedLocation.test('/api/v1/leads/imports/preview'), false)
  assert.equal(includedLocation.test('/api/v1/leads/imports/10000000-0000-4000-8000-000000000030/commit'), false)
  // 旧 web 自己的 leads 页面/列表路由仍然走 3344。
  assert.equal(includedLocation.test('/api/v1/leads/page'), true)
  assert.equal(includedLocation.test('/api/v1/leads'), true)
})

test('CSV uploads reach the web importer without capturing canonical import subroutes', () => {
  const locationMatch = includedConfig.match(/^location ~ ([^\{]+)\{/m)
  assert.ok(locationMatch, 'missing included location regex')
  const includedLocation = new RegExp(locationMatch[1].trim())
  for (const [path, expected] of [
    ['/api/v1/leads/imports', true],
    ['/api/v1/leads/imports/preview', false],
    ['/api/v1/leads/imports/10000000-0000-4000-8000-000000000030/commit', false],
    ['/api/v1/leads/imports/unknown', false],
    ['/api/v1/leads/page', true],
    ['/api/v1/leads', true],
  ]) {
    assert.equal(includedLocation.test(path), expected, path)
  }
  assert.match(includedConfig, /proxy_pass http:\/\/127\.0\.0\.1:3344;/)
})
