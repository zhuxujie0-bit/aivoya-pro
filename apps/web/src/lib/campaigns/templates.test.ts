import { describe, expect, it } from 'vitest'

import {
  OUTREACH_TEMPLATE_STORAGE_KEY,
  getUserTemplates,
  saveOutreachTemplate,
} from './templates'

function memoryStorage(seed?: string) {
  const values = new Map<string, string>()
  if (seed) values.set(OUTREACH_TEMPLATE_STORAGE_KEY, seed)
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

const rhythm = [{ day: 'D0', waitDays: 0, channel: 'email' as const, label: 'Email 首轮', done: false }]

describe('outreach template authorization compatibility', () => {
  it('reads an old template carrying authScope without treating it as invalid', () => {
    const legacy = {
      id: 'legacy-template',
      name: '旧授权模板',
      channels: ['email'],
      rhythm,
      role: '采购负责人',
      tone: '正式商务',
      authScope: 'template',
      builtin: false,
      createdAt: '2026-09-01T00:00:00.000Z',
    }

    expect(getUserTemplates(memoryStorage(JSON.stringify([legacy])))).toMatchObject([
      { id: 'legacy-template', authScope: 'template' },
    ])
  })

  it('new templates persist reusable rhythm settings without an authorization mode', () => {
    const storage = memoryStorage()
    const saved = saveOutreachTemplate({
      name: 'Email 三步触达',
      channels: ['email'],
      rhythm,
      role: '采购负责人',
      tone: '正式商务',
    }, { storage, now: '2026-09-08T00:00:00.000Z', id: 'new-template' })

    expect(saved).not.toHaveProperty('authScope')
    expect(getUserTemplates(storage)).toEqual([saved])
  })
})
