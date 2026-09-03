import { describe, expect, it } from 'vitest'

import * as contracts from '../index.js'

describe('Agent runtime registry', () => {
  it('publishes the exact eight Agents and twenty-five Skills', () => {
    expect((contracts as Record<string, unknown>).AGENT_IDS).toEqual([
      'xiwei', 'guanlan', 'lieying', 'zhiyin',
      'zhibi', 'shouheng', 'feishu', 'fupan',
    ])
    expect((contracts as Record<string, unknown>).AGENT_SKILL_IDS).toHaveLength(25)
  })
})
