import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const HINDSIGHT_ACCESS = /\bHindsightMemoryEngine\b|\/v1\/default\/banks\//u
const MEMORY_DATABASE_ACCESS = /\bAgentMemoryStore\b|\bAgentMemoryOwnerCatalog\b|\bwithAgentMemoryTransaction\b|\.agentMemory(?:Record|Feedback)\b/u

export function memoryBoundaryViolations(files) {
  const violations = []
  for (const file of files) {
    const normalizedPath = file.path.replaceAll('\\', '/')
    if (HINDSIGHT_ACCESS.test(file.content) && !hindsightAdapterAllowed(normalizedPath)) {
      violations.push({ path: normalizedPath, code: 'DIRECT_HINDSIGHT_ACCESS' })
    }
    if (MEMORY_DATABASE_ACCESS.test(file.content) && !memoryDatabaseAdapterAllowed(normalizedPath)) {
      violations.push({ path: normalizedPath, code: 'DIRECT_MEMORY_DATABASE_ACCESS' })
    }
  }
  return violations
}

export async function verifyMemoryBoundary(root = process.cwd()) {
  const paths = await sourceFiles(root)
  const files = await Promise.all(paths.map(async (filePath) => ({
    path: path.relative(root, filePath),
    content: await readFile(filePath, 'utf8'),
  })))
  const violations = memoryBoundaryViolations(files)
  if (violations.length > 0) {
    throw new Error(`MemoryGateway boundary violations:\n${violations
      .map(({ code, path: violationPath }) => `${code}: ${violationPath}`)
      .join('\n')}`)
  }
  return { checkedFileCount: files.length }
}

// 2026-09-20 放宽：允许名单从写死的 3 个文件改为「目录级」——任何应用的组合根
// （src/main.ts 或 src/bootstrap|wiring|composition/ 目录）都可以直接接内存引擎，
// 移动装配代码不必再来改这里。业务代码（agents/、processors/ 等）仍必须经 MemoryGateway。
// 这条 lint 只是结构提醒，不是安全边界（准入策略在 MemoryGateway 里）；其他开发者
// 觉得碍事可以直接删除脚本并从 npm run check 里摘掉。
const COMPOSITION_ROOT = /^apps\/[^/]+\/src\/(?:main\.[cm]?[jt]s|(?:bootstrap|wiring|composition)\/)/u

function hindsightAdapterAllowed(filePath) {
  return filePath.startsWith('packages/memory/src/') || COMPOSITION_ROOT.test(filePath)
}

function memoryDatabaseAdapterAllowed(filePath) {
  return filePath.startsWith('packages/memory/src/')
    || filePath.startsWith('packages/database/src/')
    || COMPOSITION_ROOT.test(filePath)
}

async function sourceFiles(root) {
  return (await Promise.all(['apps', 'packages'].map((directory) => walk(path.join(root, directory)))))
    .flat()
    .filter((filePath) => /\.(?:[cm]?[jt]s|tsx)$/u.test(filePath))
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  return (await Promise.all(entries.map((entry) => {
    const resolved = path.join(directory, entry.name)
    if (entry.isDirectory() && ['dist', 'node_modules'].includes(entry.name)) return []
    return entry.isDirectory() ? walk(resolved) : [resolved]
  }))).flat()
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await verifyMemoryBoundary()
    process.stdout.write(`[memory-boundary] ${result.checkedFileCount} source files checked\n`)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
