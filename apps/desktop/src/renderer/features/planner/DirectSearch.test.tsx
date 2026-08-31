// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { DirectSearch } from './DirectSearch.js'

// Leaflet 需要真实布局，jsdom 里用桩组件替代：点“确认选择”即返回固定坐标。
vi.mock('./MapPicker.js', () => ({
  MapPicker: ({ onConfirm }: { onConfirm: (selection: unknown) => void }) => (
    <button type="button" onClick={() => onConfirm({ latitude: 48.78, longitude: 9.18, label: 'Stuttgart, Germany' })}>确认选择</button>
  ),
}))

afterEach(cleanup)

function makeBridge(generate = vi.fn()) {
  return {
    planner: { generate },
    browser: { setBounds: async () => undefined },
  } as unknown as AivoyaDesktopBridge
}

describe('DirectSearch', () => {
  it('shows two direct entries and no guided chat', () => {
    render(<DirectSearch bridge={makeBridge()} onPlan={() => undefined} />)
    expect(screen.getByRole('button', { name: /关键词找客户/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /地图选范围找商家/ })).toBeTruthy()
  })

  it('starts a google_search collection from a keyword', async () => {
    const generate = vi.fn(async () => ({
      id: '10000000-0000-4000-8000-000000000010',
      originalInput: 'stainless steel fasteners',
      translatedIntent: 'stainless steel fasteners',
      companyRoles: ['buyer'],
      exclusions: [],
      location: { mode: 'global' },
      targetCount: 50,
      images: [],
      tasks: [{
        id: '10000000-0000-4000-8000-000000000011',
        surface: 'google_search',
        englishQuery: 'stainless steel fasteners',
        resultLimit: 50,
        imageAssetIds: [],
        enabled: true,
        status: 'draft',
      }],
    }))
    const onPlan = vi.fn()
    render(<DirectSearch bridge={makeBridge(generate)} onPlan={onPlan} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: /关键词找客户/ }))
    await user.type(screen.getByLabelText('搜索关键词'), 'stainless steel fasteners')
    await user.click(screen.getByRole('button', { name: /开始采集/ }))

    expect(generate).toHaveBeenCalledOnce()
    const draft = (generate.mock.calls[0] as unknown as [{ draft: { channels: string[]; location: { mode: string } } }])[0].draft
    expect(draft.channels).toEqual(['google_search'])
    expect(draft.location.mode).toBe('global')
    expect(onPlan).toHaveBeenCalledOnce()
  })

  it('requires a map selection before starting a google_maps collection', async () => {
    const generate = vi.fn()
    render(<DirectSearch bridge={makeBridge(generate)} onPlan={() => undefined} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: /地图选范围找商家/ }))
    await user.type(screen.getByLabelText('搜索关键词'), 'auto parts supplier')
    expect((screen.getByRole('button', { name: /开始采集/ }) as HTMLButtonElement).disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: /打开地图选择位置/ }))
    await user.click(screen.getByRole('button', { name: '确认选择' }))
    expect((screen.getByRole('button', { name: /开始采集/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('marks radius as confirmed for google_maps so the server accepts the draft', async () => {
    // 回归：服务端 generate 按 executableDraftIssues 校验 confirmedFields，
    // 地图模式漏了 'radius' 会被判 SEARCH_DRAFT_INCOMPLETE（400），表现为“搜索计划生成失败”。
    const generate = vi.fn(async () => ({
      id: '10000000-0000-4000-8000-000000000010',
      originalInput: 'auto parts supplier',
      translatedIntent: 'auto parts supplier',
      companyRoles: ['buyer'],
      exclusions: [],
      location: { mode: 'radius', center: { latitude: 48.78, longitude: 9.18 }, radiusKm: 50 },
      targetCount: 50,
      images: [],
      tasks: [{
        id: '10000000-0000-4000-8000-000000000011',
        surface: 'google_maps',
        englishQuery: 'auto parts supplier',
        resultLimit: 50,
        imageAssetIds: [],
        enabled: true,
        status: 'draft',
      }],
    }))
    render(<DirectSearch bridge={makeBridge(generate)} onPlan={() => undefined} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: /地图选范围找商家/ }))
    await user.type(screen.getByLabelText('搜索关键词'), 'auto parts supplier')
    await user.click(screen.getByRole('button', { name: /打开地图选择位置/ }))
    await user.click(screen.getByRole('button', { name: '确认选择' }))
    await user.click(screen.getByRole('button', { name: /开始采集/ }))

    expect(generate).toHaveBeenCalledOnce()
    const draft = (generate.mock.calls[0] as unknown as [{ draft: { confirmedFields: string[] } }])[0].draft
    expect(draft.confirmedFields).toContain('radius')
  })
})
