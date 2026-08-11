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

function hindsightAdapterAllowed(filePath) {
  return filePath.startsWith('packages/memory/src/') || filePath === 'apps/worker/src/main.ts'
}

function memoryDatabaseAdapterAllowed(filePath) {
  return filePath.startsWith('packages/memory/src/')
    || filePath.startsWith('packages/database/src/')
    || filePath === 'apps/worker/src/main.ts'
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
