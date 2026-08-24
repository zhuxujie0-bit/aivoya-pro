import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const executable = join(root, '..', '..', 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder')
const requestedArgs = process.argv.slice(2)
const requestedPlatform = requestedArgs.includes('--win') ? 'win32' : requestedArgs.includes('--linux') ? 'linux' : requestedArgs.includes('--mac') ? 'darwin' : process.platform
const requestedArch = requestedArgs.includes('--x64') ? 'x64' : requestedArgs.includes('--arm64') ? 'arm64' : process.arch
const electronDist = join(root, '..', '..', 'node_modules', 'electron', 'dist')
const canReuseInstalledRuntime = requestedPlatform === process.platform && requestedArch === process.arch && existsSync(electronDist)
const builderArgs = ['--projectDir', root, '--config', 'electron-builder.yml', ...requestedArgs]

// electron-builder otherwise downloads the same Electron archive again. Reusing the
// npm-installed runtime makes local and same-architecture CI packaging deterministic.
if (canReuseInstalledRuntime) {
  builderArgs.push(`--config.electronDist=${electronDist}`)
}

// UNSIGNED-DEV builds have no Developer ID certificate available. Without an explicit
// adhoc identity electron-builder skips signing entirely, leaving Electron's original
// signature sealed against resources electron-builder then replaces — Gatekeeper kills
// the app on launch ("damaged"). Force adhoc signing for non-SIGNED mac builds.
const releaseLabel = process.env.AIVOYA_RELEASE_LABEL || 'UNSIGNED-DEV'
if (requestedPlatform === 'darwin' && releaseLabel !== 'SIGNED') {
  builderArgs.push('--config.mac.identity=-')
}

const child = spawn(executable, builderArgs, {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, AIVOYA_RELEASE_LABEL: process.env.AIVOYA_RELEASE_LABEL || 'UNSIGNED-DEV' },
})
child.once('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exitCode = code ?? 1
})
