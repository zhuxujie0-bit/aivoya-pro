import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  executeWithProviderTimeout,
  waitForProviderPoll,
} from './live-discovery-provider-timing.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('executeWithProviderTimeout', () => {
  it('returns a successful operation result before its deadline', async () => {
    vi.useFakeTimers()

    const operation = vi.fn(async () => 'complete')

    await expect(executeWithProviderTimeout({
      timeoutMs: 1_000,
      timeoutError: () => new Error('deadline exceeded'),
      operation,
    })).resolves.toBe('complete')

    expect(operation).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts an operation when its local deadline expires', async () => {
    vi.useFakeTimers()

    const deadlineError = new Error('deadline exceeded')
    let operationSignal: AbortSignal | undefined
    const promise = executeWithProviderTimeout({
      timeoutMs: 1_000,
      timeoutError: () => deadlineError,
      operation: (signal) => new Promise((_, reject) => {
        operationSignal = signal
        signal.addEventListener('abort', () => reject(new DOMException('upstream text', 'AbortError')), { once: true })
      }),
    })
    const expectation = expect(promise).rejects.toBe(deadlineError)

    await vi.advanceTimersByTimeAsync(1_000)

    await expectation
    expect(operationSignal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses a sanitized AbortError when the caller cancels first', async () => {
    vi.useFakeTimers()

    const controller = new AbortController()
    const promise = executeWithProviderTimeout({
      signal: controller.signal,
      timeoutMs: 1_000,
      timeoutError: () => new Error('deadline exceeded'),
      operation: (signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('upstream text', 'AbortError')), { once: true })
      }),
    })
    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !error.message.includes('caller-secret-reason'))

    controller.abort('caller-secret-reason')

    await expectation
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cleans up its local timer when the operation rejects', async () => {
    vi.useFakeTimers()

    await expect(executeWithProviderTimeout({
      timeoutMs: 1_000,
      timeoutError: () => new Error('deadline exceeded'),
      operation: async () => {
        throw new Error('operation failed')
      },
    })).rejects.toThrow('operation failed')

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('waitForProviderPoll', () => {
  it('resolves after the injected delay', async () => {
    vi.useFakeTimers()

    const promise = waitForProviderPoll({ delayMs: 1_000 })

    await vi.advanceTimersByTimeAsync(999)
    let settled = false
    void promise.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects with a sanitized AbortError and clears its delay on cancellation', async () => {
    vi.useFakeTimers()

    const controller = new AbortController()
    const promise = waitForProviderPoll({ signal: controller.signal, delayMs: 1_000 })
    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !error.message.includes('caller-secret-reason'))

    controller.abort('caller-secret-reason')

    await expectation
    expect(vi.getTimerCount()).toBe(0)
  })
})
