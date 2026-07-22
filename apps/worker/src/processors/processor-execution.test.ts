import { describe, expect, it } from 'vitest'
import { executeProcessorWithTimeout } from './processor-execution.js'

describe('executeProcessorWithTimeout', () => {
  it('rejects at the deadline even when the processor ignores AbortSignal', async () => {
    const controller = new AbortController()
    const late = new Promise<{ echoed: string; completedAt: string }>((resolve) => {
      setTimeout(() => resolve({ echoed: 'late', completedAt: new Date().toISOString() }), 50)
    })

    await expect(executeProcessorWithTimeout(late, controller, 5)).rejects.toThrow('JOB_TIMEOUT after 5ms')
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
})
