#!/usr/bin/env node
// 从发布产物中移除仅 apps/desktop 需要的依赖。
//
// npm workspaces 把所有 workspace 的依赖提升到根 node_modules，所以打包时
// 排除 apps/desktop 目录并不会排除它的依赖 —— electron 系列、playwright、
// leaflet 等仍会随产物上传到服务器，而生产端永远不会加载它们。
//
// 清单从 package-lock.json 的可达性计算得出，不是手工维护：从 apps/desktop
// 可达、且从其他任何 workspace 都不可达的包才会被删除。删除后会重新验证运行时
// workspace 的依赖闭包依然完整，任何缺失都会中止并保持非零退出。

import { readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const DESKTOP = 'apps/desktop'
const dryRun = process.argv.includes('--dry-run')
const root = process.cwd()

const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const packages = lock.packages
const workspaces = manifest.workspaces ?? []

if (!workspaces.includes(DESKTOP)) {
  console.log(`${DESKTOP} is not a workspace; nothing to strip`)
  process.exit(0)
}

// npm 的解析顺序：从引用者所在目录逐层向上寻找 node_modules。
function resolve(from, name) {
  let base = from
  for (;;) {
    const candidate = `${base ? `${base}/` : ''}node_modules/${name}`
    if (packages[candidate]) return candidate
    if (base === '') return null
    const index = base.lastIndexOf('/node_modules/')
    base = index === -1 ? '' : base.slice(0, index)
  }
}

function edges(path) {
  let entry = packages[path]
  if (!entry) return []
  // workspace 链接：依赖声明在被链接的目录里。
  if (entry.link && entry.resolved) {
    path = entry.resolved
    entry = packages[path] ?? {}
  }
  const names = [
    ...Object.keys(entry.dependencies ?? {}),
    ...Object.keys(entry.devDependencies ?? {}),
    ...Object.keys(entry.optionalDependencies ?? {}),
    ...Object.keys(entry.peerDependencies ?? {}),
  ]
  return names.map((name) => [name, path])
}

function reachable(starts) {
  const seen = new Set()
  const stack = [...starts]
  while (stack.length > 0) {
    for (const [name, from] of edges(stack.pop())) {
      const found = resolve(from, name)
      if (!found) continue
      const entry = packages[found]
      const target = entry?.link && entry.resolved ? entry.resolved : found
      if (seen.has(target)) continue
      seen.add(target)
      stack.push(target)
    }
  }
  return seen
}

const others = ['', ...workspaces.filter((w) => w !== DESKTOP)]
const keep = reachable(others)
const desktop = reachable([DESKTOP])
const removable = [...desktop].filter((p) => !keep.has(p) && p.startsWith('node_modules/')).sort()

// 删除前先记录运行时闭包中「确实装在磁盘上」的包。跨平台的 optionalDependencies
// （@esbuild/android-arm 之类）本来就不会被安装，不能当作缺失。
const runtimePresent = [...keep].filter(
  (p) => p.startsWith('node_modules/') && existsSync(join(root, p)),
)

let removed = 0
for (const relative of removable) {
  const absolute = join(root, relative)
  if (!existsSync(absolute)) continue
  removed += 1
  if (!dryRun) rmSync(absolute, { recursive: true, force: true })
}

// 自检：删除前存在的运行时依赖，删除后必须一个不少。
// 宁可中止发布，也不要把缺依赖的产物送上服务器。
const lost = runtimePresent.filter((p) => !existsSync(join(root, p)))
if (lost.length > 0) {
  console.error(`runtime dependencies removed by mistake: ${lost.length}`)
  for (const p of lost.slice(0, 20)) console.error(`  ${p}`)
  process.exit(1)
}

console.log(
  `${dryRun ? 'would remove' : 'removed'} ${removed} desktop-only packages ` +
    `(${removable.length} in the lockfile closure); ` +
    `${runtimePresent.length} runtime packages verified intact`,
)
