import { spawn } from 'node:child_process'
import process from 'node:process'

const children = new Set()
const run = (command, args, env = process.env) => {
  const child = spawn(command, args, { stdio: 'inherit', env })
  children.add(child)
  child.once('exit', () => children.delete(child))
  return child
}

const vite = run('npm', ['exec', 'vite', '--', '--host', '127.0.0.1', '--port', '3366'])
const typescript = run('npm', ['exec', 'tsc', '--', '-p', 'tsconfig.main.json', '--watch', '--preserveWatchOutput'])
let electron
const launch = () => {
  electron?.kill()
  electron = run('npm', ['exec', 'electron', '--', '.'], {
    ...process.env,
    AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366',
  })
}

setTimeout(launch, 1_800)
const shutdown = () => {
  for (const child of children) child.kill('SIGTERM')
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
vite.once('exit', shutdown)
typescript.once('exit', shutdown)
