import { describe, expect, it } from 'vitest'
import { chunkPayloads } from './import-chunking.js'

describe('导入分批', () => {
  const item = (bytes: number) => ({ pad: 'x'.repeat(bytes) })

  it('单批不超过体积上限——生产 nginx 卡 1MB，超了整批 413', () => {
    // 实测：400KB → 401（到达鉴权层），2MB → 413。所以每批必须显著小于 1MB。
    const chunks = chunkPayloads(Array.from({ length: 6 }, () => item(300_000)))
    for (const chunk of chunks) {
      expect(JSON.stringify(chunk).length).toBeLessThan(1_000_000)
    }
    expect(chunks.flat()).toHaveLength(6)
  })

  it('小体积时按条数上限分批，不会一批塞太多', () => {
    const chunks = chunkPayloads(Array.from({ length: 60 }, () => item(10)))
    expect(chunks).toHaveLength(5)
    expect(chunks[0]).toHaveLength(12)
  })

  it('单条就超上限时自成一批，不拖垮其它条', () => {
    const chunks = chunkPayloads([item(10), item(900_000), item(10)])
    expect(chunks).toHaveLength(3)
    expect(chunks[1]).toHaveLength(1)
  })
})
