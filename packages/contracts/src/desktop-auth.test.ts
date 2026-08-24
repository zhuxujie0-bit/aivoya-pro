import { describe, expect, it } from 'vitest'
import {
  DesktopLoginRequestSchema,
  DesktopSessionResponseSchema,
} from './desktop-auth.js'

describe('desktop auth contracts', () => {
  it('normalizes email and tenant while remembering the desktop by default', () => {
    const request = DesktopLoginRequestSchema.parse({
      email: ' Owner@Example.COM ',
      password: 'correct-horse-battery-staple',
      tenantSlug: ' Europe-Sales ',
    })

    expect(request).toEqual({
      email: 'owner@example.com',
      password: 'correct-horse-battery-staple',
      tenantSlug: 'europe-sales',
      remember: true,
    })
  })

  it('rejects a session response without a renewable refresh credential', () => {
    const parsed = DesktopSessionResponseSchema.safeParse({
      accessToken: 'a'.repeat(64),
      accessExpiresAt: '2026-08-12T08:15:00.000Z',
      principal: {},
    })

    expect(parsed.success).toBe(false)
  })
})
