import { randomUUID } from 'node:crypto'

import {
  digitalHumanRecoveryStateSchema,
  type DigitalHumanRecoveryState,
} from '@aivoya/contracts'
import {
  DigitalHumanRecoveryStore,
  DigitalHumanRecoveryStoreError,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export class DigitalHumanRecoveryPersistenceError extends Error {
  readonly code = 'DIGITAL_HUMAN_RECOVERY_INVALID'

  constructor() {
    super('DIGITAL_HUMAN_RECOVERY_INVALID')
    this.name = 'DigitalHumanRecoveryPersistenceError'
  }
}

export type DigitalHumanRecoveryPersistence = Readonly<{
  recordSubmitted(recovery: DigitalHumanRecoveryState): Promise<void>
  load(input: Readonly<{
    tenantId: string
    generationRecordId: string
    backgroundJobId: string
    jobGeneration: number
  }>): Promise<DigitalHumanRecoveryState | null>
}>

export function createDigitalHumanRecoveryPersistence(options: Readonly<{
  store?: Pick<DigitalHumanRecoveryStore, 'recordSubmitted' | 'load'>
  runTransaction?: typeof withTenantTransaction
}> = {}): DigitalHumanRecoveryPersistence {
  const store = options.store ?? new DigitalHumanRecoveryStore()
  const runTransaction = options.runTransaction ?? withTenantTransaction
  return {
    async recordSubmitted(value) {
      const recovery = parseRecovery(value)
      await runTransaction({
        tenantId: recovery.tenantId,
        actorId: SYSTEM_ACTOR_ID,
        requestId: randomUUID(),
      }, (tx) => store.recordSubmitted(tx, {
        tenantId: recovery.tenantId,
        generationRecordId: recovery.executionBinding.generationRecordId,
        backgroundJobId: recovery.executionBinding.jobId,
        jobGeneration: recovery.executionBinding.generation,
        submittedAttemptNumber: recovery.submittedAttemptNumber,
        providerId: 'heygen',
        providerOperationId: recovery.videoId,
        recoveryState: toJsonObject(recovery),
      }))
    },
    async load(input) {
      let value
      try {
        value = await runTransaction({
          tenantId: input.tenantId,
          actorId: SYSTEM_ACTOR_ID,
          requestId: randomUUID(),
        }, (tx) => store.load(tx, input))
      } catch (error) {
        if (error instanceof DigitalHumanRecoveryStoreError) {
          throw new DigitalHumanRecoveryPersistenceError()
        }
        throw error
      }
      if (value === null) return null
      const recovery = parseRecovery(value)
      if (recovery.tenantId !== input.tenantId
        || recovery.executionBinding.generationRecordId !== input.generationRecordId
        || recovery.executionBinding.jobId !== input.backgroundJobId
        || recovery.executionBinding.generation !== input.jobGeneration) {
        throw new DigitalHumanRecoveryPersistenceError()
      }
      return recovery
    },
  }
}

function parseRecovery(value: unknown): DigitalHumanRecoveryState {
  const parsed = digitalHumanRecoveryStateSchema.safeParse(value)
  if (!parsed.success
    || parsed.data.provenance.render.providerId !== 'heygen'
    || parsed.data.videoId !== parsed.data.provenance.render.videoId) {
    throw new DigitalHumanRecoveryPersistenceError()
  }
  return parsed.data
}

function toJsonObject(value: DigitalHumanRecoveryState): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject
}
