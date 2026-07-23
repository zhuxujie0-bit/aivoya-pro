export const TEST_JOB_ENTITLEMENT_KEY = 'phase0.test.jobs'
export const TEST_JOB_PERIOD_KEY = 'development'
export const TEST_JOB_QUOTA_AMOUNT = 1n
export const PRODUCT_PARSE_ENTITLEMENT_KEY = 'product.parse'
export const PRODUCT_PARSE_QUOTA_AMOUNT = 1n
export const CONTENT_GENERATION_ENTITLEMENT_KEY = 'content.generate-text'
export const CONTENT_GENERATION_QUOTA_AMOUNT = 1n

export function productParsePeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7)
}

export function contentGenerationPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7)
}

export function jobQuotaOperationKeys(jobId: string, generation: number) {
  const prefix = `job:${jobId}:g${generation}`
  return {
    reserve: `${prefix}:reserve`,
    commit: `${prefix}:commit`,
    release: `${prefix}:release`,
  } as const
}
