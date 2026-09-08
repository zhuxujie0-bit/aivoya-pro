// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import { renderWithLanguage } from '@/i18n/test-utils'
import { DigitalHumanSection } from './DigitalHumanSection'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  return { motion: new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  }) }
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('digital avatar training after the billing merge', () => {
  it.each([
    { outcome: 201, expected: 'Training submitted · Release “授权书.pdf” + footage “产品素材.mp4”; estimated completion in 24 hours' },
    { outcome: 402, expected: 'Not enough digital avatar credits. Buy credits or upgrade your plan.' },
    { outcome: 500, expected: 'Unable to submit the training request. Please try again later.' },
    { outcome: 'network', expected: 'Unable to submit the training request. Please try again later.' },
  ])('preserves the request and uses the completion locale for $outcome', async ({ outcome, expected }) => {
    let resolve!: (value: Response) => void
    let reject!: (reason: Error) => void
    const pending = new Promise<Response>((done, fail) => { resolve = done; reject = fail })
    const fetcher = vi.fn(() => pending)
    vi.stubGlobal('fetch', fetcher)
    const onToast = vi.fn()
    renderWithLanguage(<><LanguageToggle /><DigitalHumanSection onToast={onToast} /></>, { locale: 'zh' })
    fireEvent.click(screen.getByRole('button', { name: /训练新形象/ }))
    fireEvent.change(screen.getByLabelText(/① 形象授权书/), { target: { files: [new File(['release'], '授权书.pdf')] } })
    fireEvent.change(screen.getByLabelText(/② 形象视频素材/), { target: { files: [new File(['footage'], '产品素材.mp4')] } })
    fireEvent.click(screen.getByRole('button', { name: '提交训练' }))
    expect(screen.getByRole('button', { name: '提交中…' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByText('EN'))
    expect(screen.getByRole('button', { name: 'Submitting…' })).toHaveProperty('disabled', true)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('/api/v1/digital-humans/train', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })
    await act(async () => {
      if (outcome === 'network') reject(new Error('Network failed'))
      else resolve(new Response('{}', { status: outcome as number }))
    })
    expect(onToast).toHaveBeenCalledWith(expected)
    if (outcome === 201) expect(screen.queryByLabelText(/① Avatar release/)).toBeNull()
    else {
      expect(screen.getByText('授权书.pdf')).toBeTruthy()
      expect(screen.getByText('产品素材.mp4')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Submit training' })).toHaveProperty('disabled', false)
    }
  })
})
