import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  executeWithProviderTimeout,
  waitForProviderPoll,
} from './live-discovery-provider-timing.js'
import type { LiveDiscoveryTimerScheduler } from './live-discovery-provider-timing.js'

afterEach(() => {
  vi.useRealTimers()
})

function createTrackingScheduler(): Readonly<{
  scheduler: LiveDiscoveryTimerScheduler
  activeTimers: Set<ReturnType<typeof setTimeout>>
  clearTimeout: ReturnType<typeof vi.fn>
}> {
  const activeTimers = new Set<ReturnType<typeof setTimeout>>()
  const clearTimeout = vi.fn((handle: ReturnType<typeof setTimeout>) => {
    activeTimers.delete(handle)
    globalThis.clearTimeout(handle)
  })

  return {
    scheduler: {
      setTimeout: (callback, delayMs) => {
        const handle = globalThis.setTimeout(callback, delayMs)
        activeTimers.add(handle)
        return handle
      },
      clearTimeout,
    },
    activeTimers,
    clearTimeout,
  }
}

function createTrackingAbortSignal(): Readonly<{
  controller: AbortController
  signal: AbortSignal
  addEventListener: ReturnType<typeof vi.spyOn>
  removeEventListener: ReturnType<typeof vi.spyOn>
}> {
  const controller = new AbortController()
  return {
    controller,
    signal: controller.signal,
    addEventListener: vi.spyOn(controller.signal, 'addEventListener'),
    removeEventListener: vi.spyOn(controller.signal, 'removeEventListener'),
  }
}

function expectCallerAbortListenerToBeRemoved(input: Readonly<{
  addEventListener: ReturnType<typeof vi.spyOn>
  removeEventListener: ReturnType<typeof vi.spyOn>
}>): void {
  const listener = input.addEventListener.mock.calls.find(([type]) => type === 'abort')?.[1]
  expect(listener).toBeTypeOf('function')
  expect(input.removeEventListener).toHaveBeenCalledWith('abort', listener)
}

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

  it('removes the caller listener and injected timer after the operation resolves', async () => {
    vi.useFakeTimers()

    const trackingSignal = createTrackingAbortSignal()
    const trackingScheduler = createTrackingScheduler()

    await expect(executeWithProviderTimeout({
      signal: trackingSignal.signal,
      timeoutMs: 1_000,
      scheduler: trackingScheduler.scheduler,
      timeoutError: () => new Error('deadline exceeded'),
      operation: async () => 'complete',
    })).resolves.toBe('complete')

    expect(trackingScheduler.activeTimers).toEqual(new Set())
    expect(trackingScheduler.clearTimeout).toHaveBeenCalledOnce()
    expectCallerAbortListenerToBeRemoved(trackingSignal)
  })

  it('removes the caller listener and injected timer after the operation rejects', async () => {
    vi.useFakeTimers()

    const trackingSignal = createTrackingAbortSignal()
    const trackingScheduler = createTrackingScheduler()

    await expect(executeWithProviderTimeout({
      signal: trackingSignal.signal,
      timeoutMs: 1_000,
      scheduler: trackingScheduler.scheduler,
      timeoutError: () => new Error('deadline exceeded'),
      operation: async () => {
        throw new Error('operation failed')
      },
    })).rejects.toThrow('operation failed')

    expect(trackingScheduler.activeTimers).toEqual(new Set())
    expect(trackingScheduler.clearTimeout).toHaveBeenCalledOnce()
    expectCallerAbortListenerToBeRemoved(trackingSignal)
  })

  it('settles with the timeout error when an operation ignores its abort signal', async () => {
    vi.useFakeTimers()

    const deadlineError = new Error('deadline exceeded')
    const trackingSignal = createTrackingAbortSignal()
    const trackingScheduler = createTrackingScheduler()
    let operationSignal: AbortSignal | undefined
    let rejection: unknown
    const promise = executeWithProviderTimeout({
      signal: trackingSignal.signal,
      timeoutMs: 1_000,
      scheduler: trackingScheduler.scheduler,
      timeoutError: () => deadlineError,
      operation: (signal) => {
        operationSignal = signal
        return new Promise(() => undefined)
      },
    })
    void promise.catch((error: unknown) => { rejection = error })

    await vi.advanceTimersByTimeAsync(1_000)
    await Promise.resolve()

    expect(rejection).toBe(deadlineError)
    expect(operationSignal?.aborted).toBe(true)
    expect(trackingScheduler.activeTimers).toEqual(new Set())
    expectCallerAbortListenerToBeRemoved(trackingSignal)
  })

  it('settles with a sanitized AbortError when an operation ignores caller cancellation', async () => {
    vi.useFakeTimers()

    const trackingSignal = createTrackingAbortSignal()
    const trackingScheduler = createTrackingScheduler()
    const promise = executeWithProviderTimeout({
      signal: trackingSignal.signal,
      timeoutMs: 1_000,
      scheduler: trackingScheduler.scheduler,
      timeoutError: () => new Error('deadline exceeded'),
      operation: () => new Promise(() => undefined),
    })
    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !error.message.includes('caller-secret-reason'))

    trackingSignal.controller.abort('caller-secret-reason')
    await expectation

    expect(trackingScheduler.activeTimers).toEqual(new Set())
    expectCallerAbortListenerToBeRemoved(trackingSignal)
  })

  it('prefers a caller cancellation that follows a local deadline before completion settles', async () => {
    const trackingSignal = createTrackingAbortSignal()
    let timeoutCallback: (() => void) | undefined
    const scheduler: LiveDiscoveryTimerScheduler = {
      setTimeout: (callback, delayMs) => {
        timeoutCallback = callback
        return globalThis.setTimeout(() => undefined, delayMs)
      },
      clearTimeout: (handle) => globalThis.clearTimeout(handle),
    }
    const promise = executeWithProviderTimeout({
      signal: trackingSignal.signal,
      timeoutMs: 1_000,
      scheduler,
      timeoutError: () => new Error('deadline exceeded'),
      operation: () => new Promise(() => undefined),
    })
    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.')

    timeoutCallback?.()
    trackingSignal.controller.abort('caller-secret-reason')

    await expectation
  })
})

describe('waitForProviderPoll', () => {
  it('resolves after the injected delay', async () => {
    vi.useFakeTimers()

    const trackingSignal = createTrackingAbortSignal()
    const trackingScheduler = createTrackingScheduler()
    const promise = waitForProviderPoll({
      signal: trackingSignal.signal,
      delayMs: 1_000,
      scheduler: trackingScheduler.scheduler,
    })

    await vi.advanceTimersByTimeAsync(999)
    let settled = false
    void promise.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    expect(trackingScheduler.activeTimers).toEqual(new Set())
    expectCallerAbortListenerToBeRemoved(trackingSignal)
  })

  it('rejects with a sanitized AbortError and clears its delay on cancellation', async () => {
    vi.useFakeTimers()

    const trackingSignal = createTrackingAbortSignal()
    const trackingScheduler = createTrackingScheduler()
    const promise = waitForProviderPoll({
      signal: trackingSignal.signal,
      delayMs: 1_000,
      scheduler: trackingScheduler.scheduler,
    })
    const expectation = expect(promise).rejects.toSatisfy((error: unknown) => error instanceof DOMException
      && error.name === 'AbortError'
      && error.message === 'The operation was aborted.'
      && !error.message.includes('caller-secret-reason'))

    trackingSignal.controller.abort('caller-secret-reason')

    await expectation
    expect(trackingScheduler.activeTimers).toEqual(new Set())
    expectCallerAbortListenerToBeRemoved(trackingSignal)
  })
})
