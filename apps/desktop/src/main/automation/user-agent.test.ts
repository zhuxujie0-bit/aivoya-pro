import { describe, expect, it } from 'vitest'
import { realisticUserAgent } from './user-agent.js'

describe('realisticUserAgent', () => {
  it('去掉 Electron 和产品名 token，还原成干净 Chrome UA', () => {
    const raw = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Aivoya/1.0.2 Chrome/138.0.7204.251 Electron/37.10.3 Safari/537.36'
    expect(realisticUserAgent(raw)).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.7204.251 Safari/537.36',
    )
  })

  it('已是干净 Chrome UA 时保持不变', () => {
    const clean = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'
    expect(realisticUserAgent(clean)).toBe(clean)
  })
})
