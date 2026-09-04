import type { NodeConfig } from '@aivoya/config'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import {
  createWorkerBootstrapRuntime,
  runWorkerStartupStage,
  workerStartupFailureRecord,
} from './bootstrap.js'
import { createUploadMaintenanceRole } from './maintenance/upload-maintenance-role.js'
import type { DependencyProbe } from './runtime.js'

function probe(name: string, calls: string[]): DependencyProbe {
  return {
    start: vi.fn(async () => { calls.push(`start:${name}`) }),
    stop: vi.fn(async () => { calls.push(`stop:${name}`) }),
  }
}

function workerConfig(storage: Partial<NodeConfig['storage']>): Pick<NodeConfig, 'storage'> {
  return {
    storage: {
      enabled: true,
      endpoint: 'https://storage.example',
      region: 'us-east-1',
      accessKeyId: 'access-key',
      secretAccessKey: 'secret-key',
      bucket: 'aivoya-prod',
      forcePathStyle: false,
      signedUrlTtlSeconds: 600,
      uploadTtlSeconds: 86_400,
      maxBytes: 1_073_741_824,
      partSizeBytes: 8_388_608,
      maintenanceIntervalMs: 5_000,
      maintenanceBatchSize: 7,
      ...storage,
    },
  }
}

describe('Worker production bootstrap upload maintenance', () => {
  it('emits only a fixed startup stage and safe code for nested failures', async () => {
    const secret = new Error('postgresql://user:password@internal/database')
    let failure: unknown
    try {
      await runWorkerStartupStage('postgres', async () => {
        throw secret
      })
    } catch (error) {
      failure = new AggregateError([error, secret], 'rollback failed with password')
    }

    const record = workerStartupFailureRecord(failure)
    expect(record).toEqual({
      event: 'worker.startup.failed',
      stage: 'postgres',
      safeCode: 'WORKER_POSTGRES_UNAVAILABLE',
    })
    expect(JSON.stringify(record)).not.toContain('password')
    expect(JSON.stringify(record)).not.toContain('internal')
  })

  it('labels unclassified startup failures as workload failures', () => {
    expect(workerStartupFailureRecord(new Error('opaque secret'))).toEqual({
      event: 'worker.startup.failed',
      stage: 'workload',
      safeCode: 'WORKER_WORKLOAD_STARTUP_FAILED',
    })
  })

  it('keeps the startup fallback to one structured journal line', () => {
    const source = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
    expect(source).not.toContain("process.stderr.write('WORKER_STARTUP_FAILURE")
    expect(source).toContain('process.stderr.write(`${JSON.stringify(failure)}\\n`)')
  })

  it.each([
    ['resources', 'bullmq', 'WORKER_BULLMQ_STARTUP_FAILED'],
    ['workloads', 'workload', 'WORKER_WORKLOAD_STARTUP_FAILED'],
    ['roles', 'roles', 'WORKER_ROLES_STARTUP_FAILED'],
  ] as const)('labels failing %s probes without exposing their error', async (group, stage, safeCode) => {
    const failing = probe('failing', [])
    vi.mocked(failing.start).mockRejectedValue(new Error('redis://user:secret@internal'))
    const runtime = createWorkerBootstrapRuntime({
      config: workerConfig({ enabled: false }),
      health: probe('health', []),
      resources: group === 'resources' ? [failing] : [],
      workloads: group === 'workloads' ? [failing] : [],
      roles: group === 'roles' ? [failing] : [],
      createUploadMaintenanceRole: vi.fn(),
    })

    let failure: unknown
    try { await runtime.start() } catch (error) { failure = error }
    expect(workerStartupFailureRecord(failure)).toEqual({
      event: 'worker.startup.failed',
      stage,
      safeCode,
    })
  })

  it('does not construct storage maintenance when phase one storage is disabled', async () => {
    const createMaintenance = vi.fn(() => probe('maintenance', []))
    const runtime = createWorkerBootstrapRuntime({
      config: workerConfig({ enabled: false }),
      health: probe('health', []),
      resources: [],
      roles: [],
      createUploadMaintenanceRole: createMaintenance,
    })

    await runtime.start()
    await runtime.stop()

    expect(createMaintenance).not.toHaveBeenCalled()
  })

  it('runs bounded maintenance immediately and at the configured interval inside health and shutdown lifecycle', async () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      const maintenance = {
        expireAndAbort: vi.fn(async (_now: Date, limit: number) => {
          calls.push(`maintenance:${limit}`)
          return { claimed: 0, expired: 0, failed: 0 }
        }),
      }
      const config = workerConfig({
        maintenanceIntervalMs: 5_000,
        maintenanceBatchSize: 7,
      })
      const runtime = createWorkerBootstrapRuntime({
        config,
        health: probe('health', calls),
        resources: [probe('connections', calls)],
        roles: [probe('processors', calls)],
        createUploadMaintenanceRole: (storage) => createUploadMaintenanceRole({
          maintenance,
          intervalMs: storage.maintenanceIntervalMs,
          batchSize: storage.maintenanceBatchSize,
          now: () => new Date('2026-07-23T00:00:00.000Z'),
          onError: vi.fn(),
        }),
      })

      await runtime.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(maintenance.expireAndAbort).toHaveBeenCalledTimes(1)
      expect(maintenance.expireAndAbort).toHaveBeenLastCalledWith(
        new Date('2026-07-23T00:00:00.000Z'),
        7,
      )

      await vi.advanceTimersByTimeAsync(4_999)
      expect(maintenance.expireAndAbort).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(maintenance.expireAndAbort).toHaveBeenCalledTimes(2)

      await runtime.stop()
      expect(calls).toEqual([
        'start:connections',
        'start:health',
        'maintenance:7',
        'start:processors',
        'maintenance:7',
        'stop:processors',
        'stop:health',
        'stop:connections',
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('aborts the schedule and waits for an in-flight maintenance pass before closing health resources', async () => {
    let finishPass: (() => void) | undefined
    const pass = new Promise<void>((resolve) => { finishPass = resolve })
    const calls: string[] = []
    const runtime = createWorkerBootstrapRuntime({
      config: workerConfig({ maintenanceIntervalMs: 5_000 }),
      health: probe('health', calls),
      resources: [],
      roles: [],
      createUploadMaintenanceRole: (storage) => createUploadMaintenanceRole({
        maintenance: {
          expireAndAbort: vi.fn(async () => {
            calls.push('maintenance:start')
            await pass
            calls.push('maintenance:finish')
            return { claimed: 0, expired: 0, failed: 0 }
          }),
        },
        intervalMs: storage.maintenanceIntervalMs,
        batchSize: storage.maintenanceBatchSize,
        onError: vi.fn(),
      }),
    })
    await runtime.start()
    await Promise.resolve()

    const stopping = runtime.stop()
    await Promise.resolve()
    expect(calls).toEqual(['start:health', 'maintenance:start'])

    finishPass?.()
    await stopping
    expect(calls).toEqual([
      'start:health',
      'maintenance:start',
      'maintenance:finish',
      'stop:health',
    ])
  })
})
