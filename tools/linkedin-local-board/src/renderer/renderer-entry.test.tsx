import { expect, it } from 'vitest'

it('Vitest transforms TSX renderer suites', () => {
  const element = <main aria-live="polite">renderer</main>

  expect(element.type).toBe('main')
})
