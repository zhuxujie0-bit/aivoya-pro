// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CampaignPacingSettings } from './CampaignPacingSettings'
import type { CampaignDto } from '@/lib/campaigns/client'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('saves a selected interval and daily cap for the existing campaign', async () => {
  const requests: Array<{ url: string; body: unknown }> = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ ok: true, campaign: { id: 'campaign-a', status: 'draft', dailyLimit: 25, minDelayMinutes: 10, timezone: 'Asia/Shanghai' } }))
  })
  render(<CampaignPacingSettings campaign={{ id: 'campaign-a', status: 'draft', dailyLimit: 30, minDelayMinutes: 3, timezone: 'Asia/Shanghai' } as CampaignDto} onSaved={() => undefined} />)
  expect((screen.getByLabelText('最短发送间隔') as HTMLSelectElement).value).toBe('3')
  expect((screen.getByLabelText('每日发送上限') as HTMLInputElement).value).toBe('30')
  fireEvent.change(screen.getByLabelText('最短发送间隔'), { target: { value: '10' } })
  fireEvent.change(screen.getByLabelText('每日发送上限'), { target: { value: '25' } })
  fireEvent.click(screen.getByRole('button', { name: '保存发送设置' }))
  await waitFor(() => expect(requests).toEqual([{ url: '/api/v1/campaigns/campaign-a', body: { dailyLimit: 25, minDelayMinutes: 10, timezone: 'Asia/Shanghai' } }]))
  expect((await screen.findByRole('status')).textContent).toBe('发送设置已保存')
})
