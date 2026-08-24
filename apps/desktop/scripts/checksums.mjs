import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const release = join(dirname(dirname(fileURLToPath(import.meta.url))), 'release')
const entries = (await readdir(release, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && /^Aivoya-Lead-Collector-.+\.(?:dmg|zip|exe|blockmap)$/u.test(entry.name))
  .map(({ name }) => name)
  .sort()
const lines = []
for (const name of entries) {
  const digest = createHash('sha256').update(await readFile(join(release, name))).digest('hex')
  lines.push(`${digest}  ${name}`)
}
await writeFile(join(release, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`, { mode: 0o600 })
