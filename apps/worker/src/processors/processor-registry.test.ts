import { describe, expect, it } from 'vitest'
import { createProcessorRegistry } from './processor-registry.js'

describe('createProcessorRegistry', () => {
  it('registers echo only outside production', () => {
    expect(createProcessorRegistry('development').has('system.test.echo.v1')).toBe(true)
    expect(createProcessorRegistry('production').has('system.test.echo.v1')).toBe(false)
  })
})
