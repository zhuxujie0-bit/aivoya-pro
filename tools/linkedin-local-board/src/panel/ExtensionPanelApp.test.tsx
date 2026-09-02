import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ExtensionPanelApp } from './ExtensionPanelApp'
import type { PageObservation } from './page-observation'

afterEach(cleanup)

const observed = (observation: PageObservation) => () => observation

describe('扩展面板载体', () => {
  it('已登录时显示采集工作台，并标明控制器尚未接入', () => {
    render(<ExtensionPanelApp observe={observed({
      status: 'AUTHENTICATED',
      profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', headline: '采购负责人', companyName: '真实公司', location: '宁波' },
    })} />)

    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
    expect(screen.getByText('真实登录者')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始采集' })).toHaveProperty('disabled', true)
    expect(screen.getByText(/采集控制器尚未接入/u)).toBeTruthy()
  })

  it('登录状态待确认时不说未登录，也不催用户登录', () => {
    render(<ExtensionPanelApp observe={observed({ status: 'UNKNOWN', profileUrl: null })} />)

    expect(screen.getByRole('heading', { name: '登录状态待确认' })).toBeTruthy()
    expect(screen.queryByText(/尚未登录/u)).toBeNull()
    expect(screen.queryByText(/请.*登录 LinkedIn/u)).toBeNull()
    expect(screen.queryByRole('form', { name: '采集条件' })).toBeNull()
  })

  it('未登录时给出本页登录指引，不提 Edge 也不提供代打开按钮', () => {
    render(<ExtensionPanelApp observe={observed({ status: 'LOGIN_REQUIRED', profileUrl: null })} />)

    expect(screen.getByRole('heading', { name: '等待登录 LinkedIn' })).toBeTruthy()
    expect(screen.queryByText(/Edge/u)).toBeNull()
    expect(screen.queryByRole('button', { name: /打开|聚焦/u })).toBeNull()
    expect(screen.getByText(/扩展不会代替你输入账号、点击登录或处理验证码/u)).toBeTruthy()
  })

  it('安全验证时提示人工处理，且不出现任何自动处理入口', () => {
    render(<ExtensionPanelApp observe={observed({ status: 'SECURITY_CHECK', profileUrl: null })} />)

    expect(screen.getByRole('heading', { name: '请先完成安全验证' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /验证|继续|跳过/u })).toBeNull()
  })

  it('收起后隐藏面板正文并通知宿主收缩页面右移宽度', async () => {
    const user = userEvent.setup()
    const onCollapseChange = vi.fn()
    render(<ExtensionPanelApp onCollapseChange={onCollapseChange} observe={observed({
      status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者' },
    })} />)

    await user.click(screen.getByRole('button', { name: '收起采集面板' }))
    expect(onCollapseChange).toHaveBeenCalledWith(true)
    expect(document.querySelector('.panel-shell')?.className).toContain('collapsed')

    await user.click(screen.getByRole('button', { name: '展开采集面板' }))
    expect(onCollapseChange).toHaveBeenCalledWith(false)
    expect(document.querySelector('.panel-shell')?.className).not.toContain('collapsed')
  })

  it('路由变化事件会重新读取登录态', () => {
    const observe = vi.fn<() => PageObservation>()
      .mockReturnValueOnce({ status: 'LOGIN_REQUIRED', profileUrl: null })
      .mockReturnValue({ status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/', account: { fullName: '真实登录者' } })

    render(<ExtensionPanelApp observe={observe} />)
    expect(screen.getByRole('heading', { name: '等待登录 LinkedIn' })).toBeTruthy()

    act(() => { window.dispatchEvent(new CustomEvent('aivoya:route-change')) })
    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
  })

  it('直接渲染页面已加载的头像，不经本地接口', () => {
    render(<ExtensionPanelApp observe={observed({
      status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', avatarUrl: 'https://media.licdn.com/dms/image/real.jpg' },
    })} />)

    const avatar = screen.getByRole('img', { name: '当前登录账号头像' })
    expect(avatar.getAttribute('src')).toBe('https://media.licdn.com/dms/image/real.jpg')
    expect(avatar.getAttribute('src')).not.toMatch(/\/api\/account\/avatar/u)
    // Chromium 会对扩展注入的 lazy 图错误套用页面 CSP
    expect(avatar.getAttribute('loading')).toBe('eager')
  })

  it('头像加载失败时退回占位图标，不留破图', () => {
    render(<ExtensionPanelApp observe={observed({
      status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', avatarUrl: 'https://media.licdn.com/dms/image/gone.jpg' },
    })} />)

    const avatar = screen.getByRole('img', { name: '当前登录账号头像' })
    act(() => { fireEvent.error(avatar) })
    expect(screen.queryByRole('img', { name: '当前登录账号头像' })).toBeNull()
    expect(document.querySelector('.account-avatar-fallback')).not.toBeNull()
  })

  it('图标栏与桌面客户端一致，只有领英可用', () => {
    render(<ExtensionPanelApp observe={observed({ status: 'UNKNOWN', profileUrl: null })} />)
    expect(screen.getByRole('button', { name: '领英' })).toHaveProperty('disabled', false)
    expect(screen.getByRole('button', { name: '找客户' })).toHaveProperty('disabled', true)
    expect(screen.getAllByTitle('集成后开放')).toHaveLength(6)
  })
})
