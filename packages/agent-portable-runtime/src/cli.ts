import { pathToFileURL } from 'node:url'

import { ZodError } from 'zod'

import {
  agentIdSchema,
  sanitizeAgentErrorMessage,
  type AgentId,
} from '@aivoya/contracts'

import { PortableCaseReadError } from './file-case-reader.js'
import {
  PortableOutputConflictError,
  PortableOutputStoreError,
} from './file-output-store.js'
import {
  PortableAgentModuleMissingError,
  PortableAgentModuleRegistry,
  PortableModuleRegistryError,
} from './module-registry.js'
import {
  PortableAgentRunner,
  PortableAgentRunnerError,
  PortableModuleSelectionMismatchError,
  PortablePreparedResultValidationError,
  type PortableAgentRunRequest,
} from './portable-agent-runner.js'

export interface PortableCliArguments {
  readonly caseRoot: string
  readonly outputRoot: string
  readonly agentId: AgentId
}

export interface PortableCliIo {
  stdout(line: string): void
  stderr(line: string): void
}

export interface PortableCliDependencies {
  readonly moduleRegistry?: PortableAgentModuleRegistry
  /** Passed straight through to the runner. Omitted, the case's own reader serves every port. */
  readonly decoratePorts?: PortableAgentRunRequest['decoratePorts']
}

export class PortableCliArgumentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortableCliArgumentError'
  }
}

const allowedFlags = new Set(['--case', '--out', '--module'])

export function parsePortableCliArgs(argv: readonly string[]): PortableCliArguments {
  if (argv.length === 0) {
    throw new PortableCliArgumentError('missing required portable run arguments')
  }
  if (argv.length > 64) {
    throw new PortableCliArgumentError('too many portable run arguments')
  }

  const values = new Map<string, string>()
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === undefined) break
    if (!flag.startsWith('--')) {
      throw new PortableCliArgumentError('unexpected positional argument')
    }
    if (!allowedFlags.has(flag)) {
      throw new PortableCliArgumentError(`unknown portable run flag: ${flag}`)
    }
    if (values.has(flag)) {
      throw new PortableCliArgumentError(`duplicate portable run flag: ${flag}`)
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new PortableCliArgumentError(`missing value for portable run flag: ${flag}`)
    }
    if (value.length > 4_096) {
      throw new PortableCliArgumentError(`value is too long for portable run flag: ${flag}`)
    }
    values.set(flag, value)
    index += 1
  }

  const caseRoot = values.get('--case')
  const outputRoot = values.get('--out')
  const moduleValue = values.get('--module')
  if (!caseRoot || !outputRoot || !moduleValue) {
    throw new PortableCliArgumentError('portable run requires --case, --out, and --module')
  }
  const agentId = agentIdSchema.safeParse(moduleValue)
  if (!agentId.success) {
    throw new PortableCliArgumentError('module must be one of the frozen Agent IDs')
  }
  return { caseRoot, outputRoot, agentId: agentId.data }
}

type PortableCliErrorCode =
  | 'invalid_arguments'
  | 'module_selection_mismatch'
  | 'module_missing'
  | 'invalid_case'
  | 'invalid_module_output'
  | 'output_conflict'
  | 'output_commit_failed'
  | 'invalid_registry'
  | 'module_execution_failed'
  | 'internal_error'

interface PortableCliFailure {
  readonly code: PortableCliErrorCode
  readonly diagnostic: string
  readonly exitCode: number
}

function failure(code: PortableCliErrorCode, diagnostic: string, exitCode: number): PortableCliFailure {
  return { code, diagnostic: sanitizeAgentErrorMessage(diagnostic), exitCode }
}

function classifyError(error: unknown): PortableCliFailure {
  if (error instanceof PortableCliArgumentError) {
    return failure('invalid_arguments', error.message, 2)
  }
  if (error instanceof PortableModuleSelectionMismatchError) {
    return failure('module_selection_mismatch', 'selected module does not match portable case', 3)
  }
  if (error instanceof PortableAgentModuleMissingError) {
    return failure('module_missing', 'module missing', 3)
  }
  if (error instanceof PortableOutputConflictError) {
    return failure('output_conflict', 'portable output conflict', 6)
  }
  if (error instanceof PortablePreparedResultValidationError) {
    return failure('invalid_module_output', 'module output failed validation', 5)
  }
  if (error instanceof PortableAgentRunnerError) {
    return failure('module_execution_failed', 'module execution failed', 9)
  }
  if (error instanceof PortableCaseReadError || error instanceof ZodError) {
    return failure('invalid_case', 'portable case validation failed', 4)
  }
  if (error instanceof PortableOutputStoreError) {
    return failure('output_commit_failed', 'portable output commit failed', 7)
  }
  if (error instanceof PortableModuleRegistryError) {
    return failure('invalid_registry', 'portable module registry failed', 8)
  }
  return failure('internal_error', 'portable run failed', 1)
}

export async function runPortableAgentCli(
  argv: readonly string[],
  io: PortableCliIo,
  dependencies: PortableCliDependencies = {},
): Promise<number> {
  try {
    const args = parsePortableCliArgs(argv)
    const run = await PortableAgentRunner.run({
      caseRoot: args.caseRoot,
      outputRoot: args.outputRoot,
      moduleRegistry: dependencies.moduleRegistry ?? PortableAgentModuleRegistry.empty(),
      expectedAgentId: args.agentId,
      // Spread rather than assigned: under `exactOptionalPropertyTypes` an explicit `undefined` is
      // not the same as an absent optional property, and only the absent form means "unset".
      ...(dependencies.decoratePorts ? { decoratePorts: dependencies.decoratePorts } : {}),
    })
    io.stdout(JSON.stringify({
      status: 'ok',
      caseId: run.caseId,
      agentId: run.agentId,
      skillId: run.skillId,
      runStatus: run.status,
      replayed: run.replayed,
      inputFingerprint: run.inputFingerprint,
      semanticOutputFingerprint: run.semanticOutputFingerprint,
      outputIdentity: run.outputIdentity,
    }))
    return 0
  } catch (error) {
    const portableFailure = classifyError(error)
    io.stdout(JSON.stringify({
      status: 'error',
      code: portableFailure.code,
      message: portableFailure.diagnostic,
    }))
    io.stderr(`${portableFailure.code}: ${portableFailure.diagnostic}`)
    return portableFailure.exitCode
  }
}

// Writes go straight to the process streams rather than through `console`.
// `console.*` is a banned production sink (PRODUCTION_CONSOLE_CALL in
// scripts/verify-phase-one-security.mjs), and a CLI entrypoint is not exempt.
// Everything above this point already routes output through the injected
// PortableAgentCliIo port, so this composition root is the only place that
// touches a stream directly.
//
// Direct stream writes lose one thing `console.*` provided for free:
// tolerance for a reader that closes the pipe early. A closed pipe surfaces
// as EPIPE on the stream's error event, and with no listener Node treats it
// as an uncaught error. Measured on Node v24.16.0 (200k lines | head -2):
//
//   write style           | exit code | stderr
//   ----------------------+-----------+---------------------------------
//   console.*             | 0         | 0 bytes
//   direct stream writes  | 1         | 1189-byte uncaught error stack
//
// So each process stream gets an error listener: EPIPE means the reader left
// and is ignored; any other error is rethrown. Do not remove these handlers.
export function ignorePipeClosureErrors(stream: NodeJS.WritableStream): void {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error && error.code === 'EPIPE') return
    throw error
  })
}

async function main(): Promise<void> {
  ignorePipeClosureErrors(process.stdout)
  ignorePipeClosureErrors(process.stderr)
  process.exitCode = await runPortableAgentCli(process.argv.slice(2), {
    stdout: (line) => { process.stdout.write(`${line}\n`) },
    stderr: (line) => { process.stderr.write(`${line}\n`) },
  })
}

const entrypoint = process.argv[1]
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  void main()
}
