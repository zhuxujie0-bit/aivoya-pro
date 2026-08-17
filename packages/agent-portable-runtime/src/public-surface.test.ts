import { describe, expect, it } from 'vitest'

describe('Portable Agent runtime public surface', () => {
  it('provides the provider-neutral File runtime without a default production registry', async () => {
    const modulePath = './index.js'
    const runtime = await import(/* @vite-ignore */ modulePath).catch(() => undefined)

    expect(runtime).toBeDefined()
    expect(runtime).toHaveProperty('FileCaseReader')
    expect(runtime).toHaveProperty('FileOutputStore')
    expect(runtime).toHaveProperty('PortableAgentModuleRegistry')
    expect(runtime).toHaveProperty('PortableAgentRunner')
  })
})
