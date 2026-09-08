// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import Pricing from './Pricing'
import { MemoryRouter } from 'react-router'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('Pricing action outcomes', () => {
  it('records an enterprise request before reporting submission', async () => {
    const submitted: unknown[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/v1/me/billing-intent') {
        submitted.push(JSON.parse(String(init?.body)))
        return new Response('{}', { status: 201 })
      }
      return new Response('{}', { status: 200 })
    })
    render(<MemoryRouter><Pricing /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '联系客户经理' }))
    await waitFor(() => expect(submitted).toEqual([{ kind: 'upgrade', targetPlanKey: 'enterprise', quantity: 1 }]))
    expect(toast.success).not.toHaveBeenCalledWith('已通知客户经理', expect.anything())
  })

  it('reports failure when the enterprise request is rejected', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => new Response('{}', {
      status: String(input) === '/api/v1/me/billing-intent' ? 503 : 200,
    }))
    render(<MemoryRouter><Pricing /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '联系客户经理' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('gives the free plan an actual app entry', () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 200 }))
    render(<MemoryRouter><Pricing /></MemoryRouter>)
    expect(screen.getByRole('link', { name: '免费开始' }).getAttribute('href')).toBe('/')
  })
})
