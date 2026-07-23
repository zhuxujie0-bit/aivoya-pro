import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function phaseOneScopeViolations(changedFiles) {
  return changedFiles
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.startsWith('apps/web/src/'))
}

export function assertPhaseOneScope(changedFiles) {
  const violations = phaseOneScopeViolations(changedFiles)
  if (violations.length === 0) return

  throw new Error(`Phase 1 backend scope forbids Web source changes:\n${violations.join('\n')}`)
}

export function changedFilesSince(baseRef, cwd = process.cwd()) {
  const output = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=ACDMRTUXB', `${baseRef}...HEAD`, '--'],
    { cwd, encoding: 'utf8' },
  )

  return output.split(/\r?\n/u).filter(Boolean)
}

export function verifyPhaseOneScope({
  baseRef = process.env.PHASE_ONE_BASE_REF ?? 'feat/phase-0-core-foundation',
  cwd = process.cwd(),
} = {}) {
  const changedFiles = changedFilesSince(baseRef, cwd)
  assertPhaseOneScope(changedFiles)
  return { baseRef, changedFileCount: changedFiles.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = verifyPhaseOneScope()
    process.stdout.write(
      `[phase-one-scope] ${result.changedFileCount} changed files checked against ${result.baseRef}\n`,
    )
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
