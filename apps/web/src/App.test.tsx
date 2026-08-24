// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import App from './App'

vi.mock('@/hooks/useLenis', () => ({ useLenis: vi.fn() }))
vi.mock('@/pages/Login', () => ({ default: () => <div>Login destination</div> }))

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
