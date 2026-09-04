import { describe, expect, it } from 'vitest'
import { isOpaqueGoogleRedirect, safeGoogleRedirectDestination } from './google-redirect-resolver.js'

const opaque = `https://www.google.com.hk/goto?url=CAES${'a'.repeat(40)}`

describe('Google opaque image redirect validation', () => {
  it('recognizes only explicit country-domain /goto tokens', () => {
    expect(isOpaqueGoogleRedirect(opaque)).toBe(true)
    expect(isOpaqueGoogleRedirect(`https://www.google.evil.com/goto?url=CAES${'a'.repeat(40)}`)).toBe(false)
    expect(isOpaqueGoogleRedirect('https://www.google.com.hk/search?q=x')).toBe(false)
  })

  it('accepts safe HTTPS destinations', () => {
    expect(safeGoogleRedirectDestination('https://supplier.example/products/mosquito-killer'))
      .toBe('https://supplier.example/products/mosquito-killer')
  })

  it('rejects credentials, ports, and private-network destinations', () => {
    expect(safeGoogleRedirectDestination('https://192.168.1.10/private')).toBeUndefined()
    expect(safeGoogleRedirectDestination('https://localhost/private')).toBeUndefined()
    expect(safeGoogleRedirectDestination('https://user:pass@supplier.example/private')).toBeUndefined()
    expect(safeGoogleRedirectDestination('https://supplier.example:444/private')).toBeUndefined()
  })
})
