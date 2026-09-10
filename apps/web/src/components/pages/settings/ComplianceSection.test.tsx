// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ComplianceSection } from './ComplianceSection'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion }
})

vi.mock('@/lib/settings/automation-client', () => ({
  getAutomationSettings: vi.fn(async () => ({ ok: true, settings: { inboxAutonomousReply: false } })),
  setInboxAutonomousReply: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

afterEach(() => cleanup())

describe('ComplianceSection', () => {
  it('does not present static compliance dates or claim unavailable exports succeeded', async () => {
    render(<ComplianceSection />)

    expect(screen.queryByText('2024-09-30')).toBeNull()
    expect(screen.queryByText('2024-11')).toBeNull()
    expect(screen.queryByText('2025-01-08')).toBeNull()
    expect(screen.getByText(/暂无已接入的合规凭证/)).toBeTruthy()

    const certificate = screen.getByRole('button', { name: /证书/ })
    const auditExport = screen.getByRole('button', { name: /日志导出/ })
    expect((certificate as HTMLButtonElement).disabled).toBe(true)
    expect((auditExport as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(certificate)
    fireEvent.click(auditExport)
    expect(screen.queryByText(/证书包已生成|完整日志导出任务已创建/)).toBeNull()
  })

  it('marks compliance switches unavailable instead of saving local-only changes', async () => {
    render(<ComplianceSection />)

    expect(await screen.findByText(/合规开关接口暂未接入/)).toBeTruthy()
    expect(screen.getAllByRole('switch').slice(1).every((control) => (control as HTMLButtonElement).disabled)).toBe(true)
  })

  it('allows compliance controls to wrap at the narrow desktop width', () => {
    render(<ComplianceSection />)

    const automation = screen.getByText('主动回复 · 自动跟进（信任模式）').closest('div.rounded-md')
    expect(automation?.classList.contains('flex-wrap')).toBe(true)
    const manual = screen.getByText('全部外发内容需人工授权').closest('div.rounded-md')
    expect(manual?.classList.contains('flex-wrap')).toBe(true)
  })
})
