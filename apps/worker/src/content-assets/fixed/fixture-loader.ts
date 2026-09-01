import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * `tsc` (this package's build step, see apps/worker/package.json) only emits compiled .js for
 * .ts files — it does not copy the committed .mp4 fixtures into dist/. So the fixtures only ever
 * exist under <worker-package-root>/src/content-assets/fixed/fixtures/, whether this module is
 * currently executing from src (vitest/tsx) or from dist (`node dist/main.js`). We walk up from
 * this module's own location until we find the worker package root (its package.json), then
 * resolve the fixture from that root's src/ tree — independent of process.cwd() and independent
 * of whether we're running compiled or uncompiled.
 */
function packageRoot(startDir: string): string {
  let dir = startDir
  for (let depth = 0; depth < 10; depth += 1) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('FIXED_CONTENT_ASSET_PACKAGE_ROOT_NOT_FOUND')
}

/** `relativePath` is relative to the worker package's `src/` directory, e.g. `content-assets/fixed/fixtures/factory-tour.mp4`. */
export function readFixtureBytes(relativePath: string): Uint8Array {
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  const root = packageRoot(moduleDir)
  return new Uint8Array(readFileSync(join(root, 'src', relativePath)))
}

/**
 * Fail closed: a committed fixture whose bytes no longer match its hard-coded expected digest
 * (corruption, accidental edit, wrong file swapped in) must never be served as if it were the
 * intended placeholder. Kept as a small pure function (no filesystem access) so the failure path
 * itself is directly unit-testable without depending on the real fixture files on disk.
 */
export function verifyFixtureDigest(bytes: Uint8Array, expectedSha256: string, errorCode: string): void {
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (digest !== expectedSha256) {
    throw new Error(errorCode)
  }
}
