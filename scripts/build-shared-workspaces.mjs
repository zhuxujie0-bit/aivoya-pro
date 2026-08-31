import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/**
 * The shared packages a consuming workspace must be able to typecheck against, in the order the
 * root declares them.
 *
 * Resolution is NodeNext with no `paths` mapping anywhere, so `@aivoya/<pkg>` resolves through that
 * package's `exports` to `dist/*.d.ts`. Nothing under `apps/` typechecks until those declarations
 * exist on disk. The root `workspaces` array is already maintained in dependency order, which makes
 * it the one list that cannot drift away from what actually has to be built.
 */
export function sharedWorkspaces(rootPackage) {
  const declared = rootPackage?.workspaces
  if (!Array.isArray(declared) || declared.length === 0) {
    throw new Error('root package.json declares no workspaces')
  }
  const shared = declared.filter((workspace) => workspace.startsWith('packages/'))
  if (shared.length === 0) {
    throw new Error('root package.json declares no packages/ workspace')
  }
  return shared
}

function main() {
  const root = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

  for (const workspace of sharedWorkspaces(root)) {
    // `--if-present` because a package may legitimately ship types without a build step;
    // `packages/agent-contracts` is one, and a missing script must not read as a failure.
    const built = spawnSync('npm', ['run', 'build', '--workspace', workspace, '--if-present'], {
      stdio: 'inherit',
      shell: false,
    })
    if (built.error) throw built.error
    if (built.status !== 0) {
      process.exitCode = built.status ?? 1
      return
    }
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main()
}
