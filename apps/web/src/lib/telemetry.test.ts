// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { dump, track, trackError } from './telemetry'

describe('browser telemetry', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('keeps a 300-record ring buffer and drops the oldest entries', () => {
    for (let index = 0; index < 301; index += 1) track('probe', { index })

    const records = dump()
    expect(records).toHaveLength(300)
    expect(records[0]?.payload).toEqual({ index: 1 })
    expect(records.at(-1)?.payload).toEqual({ index: 300 })
  })

  it('resets a corrupted JSON store before recording the next event', () => {
    localStorage.setItem('aivoya.telemetry.v1', '{broken')

    trackError('content.asset.thumbnail', new Error('image failed'))

    expect(dump()).toHaveLength(1)
    expect(dump()[0]).toMatchObject({
      event: 'error',
      payload: { scope: 'content.asset.thumbnail', error: 'Error: image failed' },
    })
  })
})
