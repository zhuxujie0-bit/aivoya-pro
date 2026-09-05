// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrandSection } from './BrandSection'

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}))

vi.mock('sonner', () => ({ toast }))

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('BrandSection', () => {
  it('loads persisted brand fields instead of showing hardcoded company data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      id: '11111111-1111-4111-8111-111111111111',
      version: 4,
      companyName: '库中公司',
      nameEn: 'Stored Company',
      site: 'stored.example',
      business: 'Stored business',
      address: 'Stored address',
      signature: 'Stored signature',
    }), { headers: { 'Content-Type': 'application/json' } })))

    render(<BrandSection />)

    expect(await screen.findByDisplayValue('库中公司')).toBeTruthy()
    expect(screen.getByDisplayValue('Stored Company')).toBeTruthy()
    expect(screen.getByDisplayValue('Stored signature')).toBeTruthy()
    expect(screen.queryByDisplayValue('宁波精成汽车部件有限公司')).toBeNull()
  })

  it('does not show a saved toast when the write endpoint is unavailable', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') return new Response('{}', { status: 503 })
      return new Response('null', { headers: { 'Content-Type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<BrandSection />)

    const company = await screen.findByLabelText('公司名称')
    await user.type(company, '真实公司')
    await user.type(screen.getByLabelText('英文名'), 'Real Company')
    await user.type(screen.getByLabelText('官网'), 'real.example')
    await user.type(screen.getByLabelText('主营'), 'Real business')
    await user.type(screen.getByLabelText('地址'), 'Real address')
    await user.type(screen.getByLabelText(/模板源码/), 'Real signature')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      '暂不可保存', expect.any(Object),
    ))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
