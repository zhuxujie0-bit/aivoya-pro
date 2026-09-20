// 未使用导出/类型/文件的「只降不升」闸门。
//
// 2026-09-20 决定：仓库里已有的未使用导出不删（共享契约包被桌面端依赖，删了会把冲突转嫁给别人），
// 但要保证后来者不用逐个「阅读分辨」也不会出问题——由工具判定：knip 的结果和已提交的基线比对，
// 新增一条未使用导出就失败；清掉一条则提示刷新基线。基线本身就是「哪些导出没人用」的权威清单。
//
//   node scripts/check-dead-exports.mjs           # 校验（CI / npm run check）
//   node scripts/check-dead-exports.mjs --update  # 有意增删后刷新基线
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const baselinePath = new URL('../dead-exports.baseline.json', import.meta.url)
const update = process.argv.includes('--update')

const result = spawnSync('npx', ['--no-install', 'knip', '--no-progress', '--reporter', 'json', '--include', 'files,exports,types'], {
  cwd: root, encoding: 'utf8', shell: false, maxBuffer: 64 * 1024 * 1024,
})
// knip 有发现时退出码为非零但 stdout 仍是完整 JSON；真正的执行失败 stdout 为空。
if (!result.stdout.trim()) {
  process.stderr.write(result.stderr || 'knip produced no output\n')
  process.exit(2)
}
const report = JSON.parse(result.stdout)
const entries = []
for (const issue of report.issues ?? []) {
  for (const f of issue.files ?? []) entries.push(`file ${f.name ?? issue.file}`)
  for (const e of issue.exports ?? []) entries.push(`export ${issue.file}#${e.name}`)
  for (const t of issue.types ?? []) entries.push(`type ${issue.file}#${t.name}`)
}
const current = [...new Set(entries)].sort()

if (update) {
  writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`)
  process.stdout.write(`dead-exports baseline updated: ${current.length} entries\n`)
  process.exit(0)
}

let baseline = []
try { baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) } catch { /* 首次运行视为空基线 */ }
const baselineSet = new Set(baseline)
const currentSet = new Set(current)
const added = current.filter((x) => !baselineSet.has(x))
const removed = baseline.filter((x) => !currentSet.has(x))

if (added.length > 0) {
  process.stdout.write(`新增了 ${added.length} 条未使用的导出/类型/文件（基线之外）：\n`)
  for (const x of added) process.stdout.write(`  + ${x}\n`)
  process.stdout.write('\n要么删掉它们，要么在确认有意保留后运行 node scripts/check-dead-exports.mjs --update 刷新基线。\n')
  process.exit(1)
}
if (removed.length > 0) {
  process.stdout.write(`基线里有 ${removed.length} 条已经不再是「未使用」，可运行 --update 收紧基线：\n`)
  for (const x of removed.slice(0, 20)) process.stdout.write(`  - ${x}\n`)
}
process.stdout.write(`dead-exports check OK: ${current.length} known entries, 0 new\n`)
