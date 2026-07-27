import { fileURLToPath } from 'node:url'

export function parseMajor(version) {
  const major = Number.parseInt(version.replace(/^v/, '').split('.')[0] ?? '', 10)
  if (!Number.isInteger(major)) throw new Error(`Invalid runtime version: ${version}`)
  return major
}

export function assertSupportedRuntime({ nodeVersion, npmUserAgent }) {
  if (parseMajor(nodeVersion) !== 24) {
    throw new Error(`Aivoya requires Node.js 24 LTS; received ${nodeVersion}`)
  }
  const npmVersion = /(?:^|\s)npm\/(\d+(?:\.\d+)*)/.exec(npmUserAgent)?.[1]
  if (!npmVersion || parseMajor(npmVersion) !== 11) {
    throw new Error(`Aivoya requires npm 11; received ${npmVersion ?? 'unknown'}`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  assertSupportedRuntime({
    nodeVersion: process.versions.node,
    npmUserAgent: process.env.npm_config_user_agent ?? '',
  })
  process.stdout.write('Runtime OK: Node 24 / npm 11\n')
}
