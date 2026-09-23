import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const template = await readFile(resolve(root, 'scripts/prod-local/nginx.conf.template'), 'utf8')
const liveConfig = await readFile(resolve(root, 'deploy/nginx/aivoya.nginx.conf'), 'utf8')
const script = await readFile(resolve(root, 'scripts/prod-local/prod-local.sh'), 'utf8')

function proxyTarget(config, location) {
  const match = config.match(new RegExp(`location ${location.replace(/\//g, '\\/')} \\{([\\s\\S]*?)\\n\\s*\\}`))
  assert.ok(match, `missing ${location} location`)
  return match[1].match(/proxy_pass (\S+);/)?.[1]
}

test('the local edge routes /api/ and /health/ exactly like the production nginx config', () => {
  for (const location of ['/api/', '/health/']) {
    assert.equal(proxyTarget(template, location), proxyTarget(liveConfig, location), location)
  }
})

test('the local edge installs the same web-runtime routing snippet that deploys install', () => {
  assert.match(template, /include "__CURRENT__\/deploy\/nginx\/aivoya-unibox\.nginx\.conf";/)
})

test('the local edge serves the built workbench statically under /system/', () => {
  assert.match(template, /location \^~ \/system\/ \{\s*alias "__CURRENT__\/apps\/web\/dist\/";/)
})

test('the local edge listens on loopback only', () => {
  const listens = [...template.matchAll(/^\s*listen (\S+)/gm)].map((match) => match[1])
  assert.ok(listens.length > 0)
  for (const address of listens) assert.match(address, /^(127\.0\.0\.1|\[::1\]):/)
})

test('the generated runtime env drops every development bypass', () => {
  const skipped = script.match(/case "\$key" in([\s\S]*?)esac/)?.[1] ?? ''
  for (const key of ['DEV_AUTH_BYPASS', 'DEV_LOGIN_ENABLED', 'DEVELOPMENT_*', 'NODE_ENV', 'APP_ENV', 'DATABASE_URL']) {
    assert.ok(skipped.includes(key), `${key} must not be inherited from the development .env`)
  }
  assert.match(script, /printf 'NODE_ENV=production\\nAPP_ENV=production/)
})
