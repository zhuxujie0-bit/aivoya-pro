import {
  ActiveTenantCatalog,
  ControlledArtifactResolver,
  type DatabaseClient,
  type Prisma,
} from '@aivoya/database'

import { mapPortableTerminal, type PortableTerminalStatus } from './portable-owner-bridge.js'
import type {
  PortableOwnerRecoverySource,
  RecoverablePortableOwnerCompletion,
} from './portable-owner-recovery.js'

const TERMINAL_STATUSES = ['completed', 'needs_review', 'stopped', 'failed'] as const
const OWNER_TERMINAL_STATUSES = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'BLOCKED', 'ABORTED'] as const
const CLAIM_WINDOW_MS = 5 * 60_000
const PORTABLE_RECOVERY_RESERVATION_MS = 24 * 60 * 60_000

export class PrismaPortableOwnerRecoverySource implements PortableOwnerRecoverySource {
  private readonly leaseOwner: string
  private readonly artifacts = new ControlledArtifactResolver()

  constructor(
    private readonly agentId: string,
    private readonly database: DatabaseClient,
    private readonly tenants = new ActiveTenantCatalog(database),
    leaseOwner = `portable-owner-recovery:${agentId}`,
  ) {
    this.leaseOwner = leaseOwner
  }

  async listRecoverable(limit: number): Promise<readonly RecoverablePortableOwnerCompletion[]> {
    const bounded = Math.max(1, Math.min(limit, 100))
    const result: RecoverablePortableOwnerCompletion[] = []
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      if (result.length >= bounded) break
      const claimed = await this.database.$transaction(async (tx) => {
        await installScope(tx, tenantId, this.agentId)
        const now = new Date()
        const availableLease = {
          OR: [
            { recoveryLeaseOwner: this.leaseOwner },
            { recoveryLeaseUntil: null },
            { recoveryLeaseUntil: { lt: now } },
          ],
        }
        const incompleteOwnerCompletion = {
          OR: [
            { summaries: { none: { kind: 'FINAL' as const } } },
            { reflections: { none: { reflectionKey: 'final' } } },
          ],
        }
        const workflows = await tx.agentWorkflowExecution.findMany({
          where: {
            agentId: this.agentId,
            status: { in: [...TERMINAL_STATUSES] },
            runAttempts: { some: { agentRun: {
              status: { in: ['RUNNING', ...OWNER_TERMINAL_STATUSES] },
              recoveryAvailableAt: { lte: now },
              AND: [availableLease, incompleteOwnerCompletion],
            } } },
          },
          orderBy: { completedAt: 'asc' },
          take: bounded - result.length,
          select: {
            id: true, status: true, safeError: true,
            backgroundJob: { select: { requestedById: true } },
            runAttempts: {
              where: { agentRun: {
                status: { in: ['RUNNING', ...OWNER_TERMINAL_STATUSES] },
                recoveryAvailableAt: { lte: now },
                AND: [availableLease, incompleteOwnerCompletion],
              } },
              orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: 1,
              select: { agentRun: { select: {
                id: true, tenantId: true, agentId: true, profileVersion: true,
                tuningVersion: true, status: true, businessOutcome: true,
                recoveryAttempts: true,
              } } },
            },
            artifacts: {
              where: {
                artifactKey: 'primary-result', artifactType: 'agent-skill-result', status: 'final',
                primaryForSkillExecution: { is: { status: { in: [...TERMINAL_STATUSES] } } },
              },
              select: { id: true, contentFingerprint: true, createdAt: true }, take: 1,
            },
          },
        })
        const rows: RecoverablePortableOwnerCompletion[] = []
        for (const workflow of workflows) {
          const run = workflow.runAttempts[0]?.agentRun
          const artifact = workflow.artifacts[0]
          if (!run || !artifact || !isTerminal(workflow.status)) continue
          const mapped = mapPortableTerminal(workflow.status)
          if (run.status !== 'RUNNING'
            && (run.status !== mapped.status || run.businessOutcome !== mapped.outcome)) continue
          const error = safeError(workflow.safeError)
          const reference = await this.artifacts.resolve(tx, {
            tenantId,
            agentId: this.agentId,
            ownerAgentRunId: run.id,
            workflowExecutionId: workflow.id,
            artifactId: artifact.id,
          })
          const leased = await tx.agentRun.updateMany({ where: {
            id: run.id, status: run.status, recoveryAttempts: run.recoveryAttempts,
            recoveryAvailableAt: { lte: now }, AND: [availableLease, incompleteOwnerCompletion],
          }, data: {
            ...(run.status === 'RUNNING' ? {
              status: mapped.status,
              businessOutcome: mapped.outcome,
              finishedAt: now,
              ...(error ? { safeErrorCode: error.code, safeErrorMessage: error.message } : {}),
            } : {}),
            recoveryLeaseOwner: this.leaseOwner,
            recoveryLeaseUntil: new Date(now.getTime() + PORTABLE_RECOVERY_RESERVATION_MS),
            recoveryAvailableAt: new Date(now.getTime() + CLAIM_WINDOW_MS),
            recoveryAttempts: { increment: 1 },
          } })
          if (leased.count !== 1) continue
          rows.push({
            run: { id: run.id, tenantId: run.tenantId, agentId: run.agentId,
              actorId: workflow.backgroundJob.requestedById, profileVersion: run.profileVersion,
              tuningVersion: run.tuningVersion },
            terminal: {
              ...mapped,
              outputRefs: [reference],
              ...(error ? { error } : {}),
              signals: {},
            },
          })
        }
        return rows
      })
      result.push(...claimed)
    }
    return result
  }

  async markRecoveryFailed(item: RecoverablePortableOwnerCompletion): Promise<void> {
    await this.database.$transaction(async (tx) => {
      await installScope(tx, item.run.tenantId, this.agentId)
      const current = await tx.agentRun.findFirst({ where: {
        id: item.run.id, agentId: this.agentId, status: { not: 'RUNNING' },
        recoveryLeaseOwner: this.leaseOwner,
      }, select: { recoveryAttempts: true } })
      if (!current) return
      const delayMs = Math.min(60 * 60_000, 5_000 * (2 ** Math.min(current.recoveryAttempts - 1, 9)))
      const now = new Date()
      await tx.agentRun.updateMany({ where: {
        id: item.run.id, recoveryLeaseOwner: this.leaseOwner, status: { not: 'RUNNING' },
      }, data: {
        recoveryLeaseUntil: new Date(now.getTime() + PORTABLE_RECOVERY_RESERVATION_MS),
        recoveryAvailableAt: new Date(now.getTime() + delayMs),
      } })
    })
  }
}

async function installScope(tx: Prisma.TransactionClient, tenantId: string, agentId: string) {
  await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
  await tx.$queryRaw`SELECT set_config('app.agent_id', ${agentId}, true)`
}

function isTerminal(value: string): value is PortableTerminalStatus {
  return (TERMINAL_STATUSES as readonly string[]).includes(value)
}

function safeError(value: Prisma.JsonValue | null): { code: string, message: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const code = value.code
  const message = value.message
  return typeof code === 'string' && typeof message === 'string' ? { code, message } : null
}
