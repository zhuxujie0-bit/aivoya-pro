// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Outlet } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import App from './App'

vi.mock('@/hooks/useLenis', () => ({ useLenis: vi.fn() }))
vi.mock('@/pages/Login', () => ({ default: () => <div>Login destination</div> }))
// The shell fetches the session; the routing table is what these tests cover.
vi.mock('@/components/layout/AppLayout', () => ({
  default: () => <div><span>App shell</span><Outlet /></div>,
}))

afterEach(cleanup)

describe('public routes', () => {
  it('keeps self-service registration unavailable while accounts are provisioned', () => {
    render(
      <MemoryRouter initialEntries={['/register']}>
        <App />
      </MemoryRouter>,
    )

    expect(screen.getByText('Login destination')).toBeTruthy()
  })
})

describe('unknown addresses', () => {
  it('keeps the shell and explains the address instead of rendering a blank page', () => {
    // Without a catch-all route the whole <Routes> renders null: the navigation
    // disappears too, so a stale bookmark leaves the customer on a white screen
    // that changing the address does not recover from.
    render(
      <MemoryRouter initialEntries={['/content-assets']}>
        <App />
      </MemoryRouter>,
    )

    expect(screen.getByText('App shell')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '找不到这个页面' })).toBeTruthy()
    expect(screen.getByText(/\/content-assets/)).toBeTruthy()
  })

  it('offers a way back to the workspace', () => {
    render(
      <MemoryRouter initialEntries={['/does/not/exist']}>
        <App />
      </MemoryRouter>,
    )

    expect(screen.getByRole('button', { name: '回到增长工作台' })).toBeTruthy()
  })
})
