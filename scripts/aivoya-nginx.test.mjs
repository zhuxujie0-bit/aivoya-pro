import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const config = await readFile(resolve(root, 'website/deploy/aivoya.nginx.conf'), 'utf8')
const includedConfig = await readFile(resolve(root, 'website/deploy/aivoya-unibox.nginx.conf'), 'utf8')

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
