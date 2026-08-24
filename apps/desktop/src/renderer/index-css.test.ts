import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const sharedTokens = [
  '--background', '--foreground', '--primary', '--secondary', '--muted-foreground',
  '--border', '--ring', '--radius', '--sidebar-background', '--sidebar-foreground',
  '--sidebar-primary', '--sidebar-accent', '--font-display', '--font-sans', '--font-mono',
] as const

describe('desktop visual tokens', () => {
  it('stays aligned with the Aivoya Web semantic values', async () => {
    const root = resolve(import.meta.dirname, '../../../..')
    const [web, desktop] = await Promise.all([
      readFile(resolve(root, 'apps/web/src/index.css'), 'utf8'),
      readFile(resolve(root, 'apps/desktop/src/renderer/index.css'), 'utf8'),
    ])
    for (const token of sharedTokens) {
      expect(tokenValue(desktop, token), token).toBe(tokenValue(web, token))
    }
  })
})

function tokenValue(css: string, token: string): string | undefined {
  return new RegExp(`${token}\\s*:\\s*([^;]+)`, 'u').exec(css)?.[1]?.trim()
}
