import { describe, expect, it } from 'vitest'

import { parsePortableJson } from './strict-json.js'

describe('parsePortableJson', () => {
  it('keeps __proto__ as inert JSON data instead of changing the parsed object prototype', () => {
    const parsed = parsePortableJson('{"__proto__":{"polluted":true}}') as Record<string, unknown>

    expect(Object.getPrototypeOf(parsed)).toBeNull()
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true)
    expect(parsed.__proto__).toEqual({ polluted: true })
  })
})
