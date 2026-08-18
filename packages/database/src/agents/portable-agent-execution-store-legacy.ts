import {
  parsePreparedAgentExecutionForScope,
  PortablePreparedResultValidationError,
  portableArtifactStorageId,
  type PortableAgentModule,
  type PortableReadPorts,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import type {
  AgentSkillId,
  AgentSkillInput,
} from '@aivoya/contracts'

import type { DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import type {
  AgentArtifactDraft,
  AgentJobClaim,
  AgentJobExecutionContext,
  AgentRunContextScope,
  AgentRunStore,
} from './agent-run-store.js'

type Tx = Prisma.TransactionClient

export const PORTABLE_AGENT_EXECUTION_STORE_ERROR_CODES = Object.freeze([
  'PORTABLE_EXECUTION_VALIDATION',
  'PORTABLE_EXECUTION_RUN_MISMATCH',
  'PORTABLE_EXECUTION_CLAIM_MISMATCH',
  'PORTABLE_EXECUTION_PREPARED_INVALID',
  'PORTABLE_EXECUTION_DOMAIN_HOOK_MISSING',
  'PORTABLE_EXECUTION_EVIDENCE_CLOSURE',
] as const)

export type PortableAgentExecutionStoreErrorCode =
  (typeof PORTABLE_AGENT_EXECUTION_STORE_ERROR_CODES)[number]

export class PortableAgentExecutionStoreError extends Error {
  readonly code: PortableAgentExecutionStoreErrorCode

  constructor(code: PortableAgentExecutionStoreErrorCode, message: string) {
    super(message)
    this.name = 'PortableAgentExecutionStoreError'
    this.code = code
  }
}

function fail(code: PortableAgentExecutionStoreErrorCode, message: string): never {
  throw new PortableAgentExecutionStoreError(code, message)
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertExecutionIdentity(execution: PortableClaimedRunExecution): void {
  for (const [label, value] of [
    ['jobId', execution.claim.jobId],
    ['agentRunId', execution.agentRunId],
    ['skillRunId', execution.skillRunId],
  ] as const) {
    if (!UUID_PATTERN.test(value)) fail('PORTABLE_EXECUTION_VALIDATION', `${label} must be a UUID`)
  }
  if (!Number.isInteger(execution.claim.generation) || execution.claim.generation < 0
    || !Number.isInteger(execution.claim.attemptNumber) || execution.claim.attemptNumber < 1) {
    fail('PORTABLE_EXECUTION_VALIDATION', 'claim generation and job attempt must be valid')
  }
  for (const [label, value] of [
    ['startedAt', execution.startedAt],
    ['completedAt', execution.completedAt],
  ] as const) {
    if (Number.isNaN(new Date(value).getTime())) {
      fail('PORTABLE_EXECUTION_VALIDATION', `${label} must be an RFC 3339 instant`)
    }
  }
}

function sameExecutionContext(left: AgentJobExecutionContext, right: AgentJobExecutionContext): boolean {
  return left.tenantId === right.tenantId
    && left.actorId === right.actorId
    && left.requestId === right.requestId
    && (left.correlationId ?? null) === (right.correlationId ?? null)
}

export interface PortableClaimedRunExecution {
  readonly claim: AgentJobClaim
  readonly agentRunId: string
  readonly skillRunId: string
  readonly startedAt: string
  readonly completedAt: string
}

export interface PortableAgentExecutionAdapter<TDomainStorage = unknown> {
  reconstructInput(
    snapshot: unknown,
    identity: { readonly agentRunId: string, readonly skillRunId: string },
  ): AgentSkillInput
  resolveSkillId(input: AgentSkillInput): AgentSkillId
  buildReadPorts(
    tx: Tx,
    context: AgentRunContextScope,
    input: AgentSkillInput,
  ): Promise<PortableReadPorts>
  validatePrepared?(
    context: AgentRunContextScope,
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
  ): void | Promise<void>
  commitDomainMutations?(
    tx: Tx,
    context: AgentRunContextScope,
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
  ): Promise<TDomainStorage | undefined>
}

type SharedRunStore = Pick<AgentRunStore,
  | 'jobExecutionContext'
  | 'fenceJobExecutionContext'
  | 'getRun'
  | 'startOrReplaySkillRun'
  | 'findArtifactStorageId'
  | 'appendArtifact'
  | 'finishSkillRun'
  | 'finishRun'
>

export interface PortableAgentExecutionStoreOptions<TDomainStorage> {
  readonly prisma: DatabaseClient
  readonly runs: SharedRunStore
  readonly module: PortableAgentModule
  readonly adapter: PortableAgentExecutionAdapter<TDomainStorage>
}

export interface PortableAgentExecutionStorage<TDomainStorage> {
  readonly skillRunReplayed: boolean
  readonly primaryArtifactId: string
  readonly artifactRowIds: Readonly<Record<string, string>>
  readonly artifactsReplayed: boolean
  readonly domain?: TDomainStorage
}

export interface PortableAgentExecutionOutcome<TDomainStorage> {
  readonly prepared: PreparedAgentExecution
  readonly storage: PortableAgentExecutionStorage<TDomainStorage>
}

export class PortableAgentExecutionStore<TDomainStorage = unknown> {
  private readonly prisma: DatabaseClient
  private readonly runs: SharedRunStore
  private readonly module: PortableAgentModule
  private readonly adapter: PortableAgentExecutionAdapter<TDomainStorage>

  constructor(options: PortableAgentExecutionStoreOptions<TDomainStorage>) {
    this.prisma = options.prisma
    this.runs = options.runs
    this.module = options.module
    this.adapter = options.adapter
  }

  async executeClaimedRun(
    execution: PortableClaimedRunExecution,
  ): Promise<PortableAgentExecutionOutcome<TDomainStorage>> {
    assertExecutionIdentity(execution)
    return this.prisma.$transaction(async (tx) => {
      const trusted = await this.runs.jobExecutionContext(tx, execution.claim)
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${trusted.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${trusted.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${trusted.requestId}, true)`
      const context: AgentRunContextScope = {
        tenantId: trusted.tenantId,
        actorId: trusted.actorId,
        requestId: trusted.requestId,
      }

      const run = await this.runs.getRun(tx, execution.agentRunId)
      if (!run
        || run.backgroundJobId !== execution.claim.jobId
        || run.agentId !== this.module.agentId) {
        fail('PORTABLE_EXECUTION_RUN_MISMATCH', 'Agent run is not bound to the claimed job and module Agent')
      }

      const input = this.adapter.reconstructInput(run.safeInputSnapshot, {
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
      })
      const skillId = this.adapter.resolveSkillId(input)
      if (input.context.tenantId !== trusted.tenantId
        || input.context.actorId !== trusted.actorId
        || input.context.agentId !== this.module.agentId
        || input.context.agentRunId !== execution.agentRunId
        || input.context.skillRunId !== execution.skillRunId
        || !this.module.skillIds.includes(skillId)) {
        fail('PORTABLE_EXECUTION_RUN_MISMATCH', 'input, module, run, or Skill identity disagrees')
      }

      const started = await this.runs.startOrReplaySkillRun(tx, context, {
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
        skillId,
        skillVersion: this.module.moduleVersion,
        input,
        startedAt: execution.startedAt,
      })
      const ports = await this.adapter.buildReadPorts(tx, context, input)
      const rawPrepared = await this.module.prepare(
        structuredClone(input.context),
        structuredClone(input),
        ports,
      )
      let prepared: PreparedAgentExecution
      try {
        prepared = parsePreparedAgentExecutionForScope(rawPrepared, {
          tenantId: trusted.tenantId,
          skillId,
        })
      } catch (error) {
        if (error instanceof PortablePreparedResultValidationError) {
          fail('PORTABLE_EXECUTION_PREPARED_INVALID', error.message)
        }
        throw error
      }
      await this.adapter.validatePrepared?.(context, input, prepared)

      const revalidated = await this.runs.jobExecutionContext(tx, execution.claim)
      if (!sameExecutionContext(revalidated, trusted)) {
        fail('PORTABLE_EXECUTION_CLAIM_MISMATCH', 'claimed job execution context changed during preparation')
      }
      const fenced = await this.runs.fenceJobExecutionContext(tx, execution.claim)
      if (!sameExecutionContext(fenced, trusted)) {
        fail('PORTABLE_EXECUTION_CLAIM_MISMATCH', 'locked claimed job execution context changed')
      }

      if (prepared.domainMutations.length > 0 && !this.adapter.commitDomainMutations) {
        fail('PORTABLE_EXECUTION_DOMAIN_HOOK_MISSING', 'Prepared domain mutations require an explicit adapter commit hook')
      }
      const domain = prepared.domainMutations.length > 0
        ? await this.adapter.commitDomainMutations!(tx, context, input, prepared)
        : undefined
      const artifacts = await this.appendPreparedArtifacts(tx, context, execution, prepared)
      const finishedSkill = await this.runs.finishSkillRun(tx, context, {
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
        result: prepared.result,
        completedAt: execution.completedAt,
      })
      await this.runs.finishRun(tx, context, {
        agentRunId: execution.agentRunId,
        status: prepared.result.status,
        completedAt: execution.completedAt,
        ...(prepared.result.error ? { error: prepared.result.error } : {}),
      })

      return {
        prepared,
        storage: {
          skillRunReplayed: started.replayed,
          primaryArtifactId: finishedSkill.primaryArtifactId,
          artifactRowIds: artifacts.rowIds,
          artifactsReplayed: artifacts.allReplayed,
          ...(domain === undefined ? {} : { domain }),
        },
      }
    })
  }

  private async appendPreparedArtifacts(
    tx: Tx,
    context: AgentRunContextScope,
    execution: PortableClaimedRunExecution,
    prepared: PreparedAgentExecution,
  ): Promise<{ rowIds: Record<string, string>, allReplayed: boolean }> {
    const projectionById = new Map(prepared.evidenceProjections.map((ref) => [ref.id, ref]))
    const rowIds: Record<string, string> = {}
    let allReplayed = true
    for (const artifact of prepared.artifacts) {
      const evidenceRefs = artifact.evidenceIds.map((evidenceId) => {
        const ref = projectionById.get(evidenceId)
        if (!ref) {
          return fail(
            'PORTABLE_EXECUTION_EVIDENCE_CLOSURE',
            'artifact evidence projection is missing from the strict Prepared closure',
          )
        }
        return ref
      })
      const existingStorageId = await this.runs.findArtifactStorageId(tx, context, {
        agentRunId: execution.agentRunId,
        artifactKey: artifact.artifactId,
        artifactVersion: artifact.version,
      })
      const draft: AgentArtifactDraft = {
        artifactId: existingStorageId ?? portableArtifactStorageId({
          tenantId: context.tenantId,
          agentRunId: execution.agentRunId,
          artifactKey: artifact.artifactId,
          artifactVersion: artifact.version,
        }),
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
        artifactKey: artifact.artifactId,
        artifactType: artifact.artifactType,
        artifactVersion: artifact.version,
        schemaVersion: artifact.schemaVersion,
        status: 'final',
        canonicalJson: artifact.canonicalJson,
        nativeFingerprint: artifact.fingerprint,
        evidenceRefs,
      }
      const appended = await this.runs.appendArtifact(tx, context, draft)
      rowIds[artifact.artifactId] = appended.artifactId
      allReplayed = allReplayed && appended.replayed
    }
    return { rowIds, allReplayed }
  }
}
