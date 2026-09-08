import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const guard = fileURLToPath(new URL('./check-interface-copy.mjs', import.meta.url))
const page = 'apps/web/src/pages/Example.tsx'
const catalog = 'apps/web/src/i18n/catalogs/example.ts'
const validCatalog = 'export default defineMessages({ zh: { "example.label": "标签 {count}" }, en: { "example.label": "Labels: {count}" } })'

function fixture(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'aivoya-i18n-guard-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [relative, source] of Object.entries({ [catalog]: validCatalog, ...files })) {
    const filename = path.join(root, relative)
    mkdirSync(path.dirname(filename), { recursive: true })
    writeFileSync(filename, source)
  }
  return root
}

function run(root, args = []) {
  const result = spawnSync(process.execPath, [guard, '--root', root, ...args], { encoding: 'utf8', cwd: tmpdir() })
  assert.equal(result.error, undefined)
  return { status: result.status, output: result.stdout + result.stderr }
}

test('accepts translated UI and preserves explicitly marked source content', (t) => {
  const root = fixture(t, { [page]: [
    'import { originalText } from "@/i18n/types"',
    'import "中文模块"',
    '// 中文注释 is not rendered',
    'type Tone = "正式" | "简洁"',
    'const source = originalText("原始客户公司")',
    'const detail = originalText(`原始订单 ${order.id} 的商品`)',
    'export default () => <div>{t("example.label", { count: 1 })}{source}{detail}{customer.name}</div>',
  ].join('\n') })
  const result = run(root)
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /Interface copy check passed/)
})

for (const [name, source, expected] of [
  ['JSX labels', 'export default () => <button>保存</button>', '保存'],
  ['attributes', 'export default () => <input aria-label="搜索" />', '搜索'],
  ['toast copy', 'toast.error("上传失败")', '上传失败'],
  ['template copy', 'const label = `共 ${count} 个客户`', '共'],
  ['runtime values next to type-only values', 'type Tone = "正式"; const label = "提交"', '提交'],
]) {
  test(`rejects untranslated ${name} with a source location`, (t) => {
    const result = run(fixture(t, { [page]: source }))
    assert.equal(result.status, 1, result.output)
    assert.match(result.output, /apps\/web\/src\/pages\/Example\.tsx:1:\d+ untranslated Han interface copy/)
    assert.ok(result.output.includes(expected), result.output)
    assert.ok(!result.output.includes('"正式"'), result.output)
  })
}

test('ignores application test files while scanning every interface directory', (t) => {
  const root = fixture(t, {
    'apps/web/src/pages/Example.test.tsx': '<div>测试文案</div>',
    'apps/web/src/components/shared/Example.spec.tsx': '<div>测试文案</div>',
    'apps/web/src/components/layout/Example.tsx': '<div>导航</div>',
    'apps/web/src/components/pages/example/Nested.tsx': '<div>嵌套</div>',
    'apps/web/src/components/shared/Example.tsx': '<div>共享</div>',
  })
  const result = run(root)
  assert.equal(result.status, 1, result.output)
  assert.ok(!result.output.includes('测试文案'), result.output)
  for (const expected of ['导航', '嵌套', '共享']) assert.ok(result.output.includes(expected), result.output)
})

test('has no migration-file or LanguageToggle basename exemption', (t) => {
  const result = run(fixture(t, {
    'apps/web/src/pages/Login.tsx': '<div>登录</div>',
    'apps/web/src/pages/PageStub.tsx': '<div>正在开发</div>',
    'apps/web/src/components/layout/CommandPalette.tsx': '<div>跳转</div>',
    'apps/web/src/components/shared/LanguageToggle.tsx': '<div>中文</div>',
  }))
  assert.equal(result.status, 1, result.output)
  for (const expected of ['登录', '正在开发', '跳转', '中文']) assert.ok(result.output.includes(expected), result.output)
})

test('originalText marks only its data argument, not neighboring interface copy', (t) => {
  const result = run(fixture(t, { [page]: 'const value = originalText(`商品 ${name}`); toast("提交失败")' }))
  assert.equal(result.status, 1, result.output)
  assert.ok(result.output.includes('提交失败'), result.output)
  assert.ok(!result.output.includes('商品'), result.output)
})

for (const [name, source, expected] of [
  ['missing English entries', 'export default defineMessages({ zh: { "example.label": "标签" }, en: {} })', 'missing translation'],
  ['placeholder mismatch', 'export default defineMessages({ zh: { "example.label": "共 {count}" }, en: { "example.label": "Total {total}" } })', 'mismatched placeholders'],
  ['duplicate keys within a locale', 'export default defineMessages({ zh: { "example.label": "一", "example.label": "二" }, en: { "example.label": "Two" } })', 'duplicate translation key'],
  ['nonliteral messages', 'export default defineMessages({ zh: { "example.label": dynamic }, en: { "example.label": "Label" } })', 'literal message'],
  ['wrong namespaces', 'export default defineMessages({ zh: { "other.label": "标签" }, en: { "other.label": "Label" } })', 'wrong namespace'],
]) {
  test(`rejects catalogs with ${name}`, (t) => {
    const result = run(fixture(t, { [catalog]: source }))
    assert.equal(result.status, 1, result.output)
    assert.ok(result.output.includes(expected), result.output)
  })
}

test('rejects undefined literal translation keys used in components and local helpers', (t) => {
  const result = run(fixture(t, {
    [page]: '<div>{t("example.missing")}</div>',
    'apps/web/src/components/pages/example/helper.ts': 'export const label = (t) => t("example.helperMissing")',
  }))
  assert.equal(result.status, 1, result.output)
  for (const key of ['example.missing', 'example.helperMissing']) assert.ok(result.output.includes(`missing translation key ${key}`), result.output)
})

test('rejects malformed catalog shapes instead of silently skipping their entries', (t) => {
  const result = run(fixture(t, { [catalog]: 'export default buildCatalog()' }))
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /literal.*catalog|catalog.*literal/)
})
