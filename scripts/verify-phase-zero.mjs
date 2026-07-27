import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const PHASE_ZERO_STEPS = Object.freeze([
  { name: 'runtime', command: 'npm', args: ['run', 'verify:runtime'] },
  { name: 'web-contract', command: 'npm', args: ['run', 'verify:web'] },
  { name: 'database-schema', command: 'npm', args: ['run', 'db:validate'] },
  { name: 'lint', command: 'npm', args: ['run', 'lint'] },
  { name: 'typecheck', command: 'npm', args: ['run', 'typecheck'] },
  { name: 'unit', command: 'npm', args: ['run', 'test'] },
  { name: 'integration', command: 'npm', args: ['run', 'test:integration'] },
  { name: 'build', command: 'npm', args: ['run', 'build'] },
])

function runStep(step) {
  return new Promise((resolve, reject) => {
    const child = spawn(step.command, step.args, {
      cwd: process.cwd(),
      env: process.env,
      stdio: 'inherit',
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${step.name} failed (code=${code ?? 'null'}, signal=${signal ?? 'none'})`))
    })
  })
}

export async function verifyPhaseZero() {
  for (const step of PHASE_ZERO_STEPS) {
    process.stdout.write(`\n[phase-zero] ${step.name}\n`)
    await runStep(step)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyPhaseZero()
    process.stdout.write('\n[phase-zero] verification passed\n')
  } catch (error) {
    process.stderr.write(`[phase-zero] ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
