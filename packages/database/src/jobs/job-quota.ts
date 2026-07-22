export const TEST_JOB_ENTITLEMENT_KEY = 'phase0.test.jobs'
export const TEST_JOB_PERIOD_KEY = 'development'
export const TEST_JOB_QUOTA_AMOUNT = 1n

export function jobQuotaOperationKeys(jobId: string, generation: number) {
  const prefix = `job:${jobId}:g${generation}`
  return {
    reserve: `${prefix}:reserve`,
    commit: `${prefix}:commit`,
    release: `${prefix}:release`,
  } as const
}
