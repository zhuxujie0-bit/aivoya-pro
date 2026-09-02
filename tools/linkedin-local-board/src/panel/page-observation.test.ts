import { describe, expect, it } from 'vitest'

import { buildAccountView } from '../renderer/view-model'
import { boardStateFromObservation } from './page-observation'

const observedAt = '2026-09-02T15:00:00.000Z'

describe('页面观察结果映射为面板状态', () => {
  it('已登录且拿到本人资料时，账号卡显示真实姓名与资料声明职位', () => {
    const state = boardStateFromObservation({
      status: 'AUTHENTICATED',
      profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', headline: '采购负责人', title: null, companyName: '真实公司', location: '宁波', avatarUrl: 'https://media.licdn.com/x.jpg' },
    }, observedAt)

    const account = buildAccountView(state.runtime.account, state.runtime.browser)
    expect(state.runtime.browser.status).toBe('已登录')
    expect(account.name).toBe('真实登录者')
    expect(account.role).toBe('采购负责人')
    expect(account.company).toBe('资料声明公司：真实公司')
    expect(account.location).toBe('宁波')
    expect(account.observedAt).toBe(observedAt)
  })

  it('资料里的 title 只表述为资料声明，不断言当前在职事实', () => {
    const state = boardStateFromObservation({
      status: 'AUTHENTICATED',
      profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', headline: null, title: '采购总监', companyName: null, location: null, avatarUrl: null },
    }, observedAt)
    expect(buildAccountView(state.runtime.account, state.runtime.browser).role).toBe('资料声明职位：采购总监')
  })

  it('UNKNOWN 保持待确认，不会被压成未登录', () => {
    const state = boardStateFromObservation({ status: 'UNKNOWN', profileUrl: null }, observedAt)
    const account = buildAccountView(state.runtime.account, state.runtime.browser)
    expect(state.runtime.browser.status).toBe('登录状态待确认')
    expect(account.name).toBe('登录状态待确认')
    expect(account.name).not.toBe('尚未登录')
  })

  it('LOGIN_REQUIRED 才是未登录，并进入登录助手', () => {
    const state = boardStateFromObservation({ status: 'LOGIN_REQUIRED', profileUrl: null }, observedAt)
    expect(state.runtime.browser.status).toBe('等待登录')
    expect(state.runtime.executionMode).toBe('BROWSER_BRIDGE')
    expect((state.runtime.browserBridge as Record<string, unknown>).status).toBe('WAITING_FOR_LOGIN')
    expect(buildAccountView(state.runtime.account, state.runtime.browser).name).toBe('尚未登录')
  })

  it('SECURITY_CHECK 需要人工处理，且不自动点击任何验证', () => {
    const state = boardStateFromObservation({ status: 'SECURITY_CHECK', profileUrl: null }, observedAt)
    expect(state.runtime.browser.needsHuman).toBe(true)
    expect((state.runtime.browserBridge as Record<string, unknown>).status).toBe('SECURITY_CHECK')
  })

  it('已登录但资料页还没读到时，账号卡显示读取中而不是编造资料', () => {
    const state = boardStateFromObservation({ status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/' }, observedAt)
    expect(state.runtime.account).toBeNull()
    expect(buildAccountView(state.runtime.account, state.runtime.browser).name).toBe('正在读取账号资料')
  })

  it('控制器未接入时任务计数全为零，不显示任何合成进度或结果', () => {
    const state = boardStateFromObservation({ status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/' }, observedAt)
    expect(state.runtime.counts).toEqual({ target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 })
    expect(state.runtime.recentResults).toEqual([])
    expect(state.runtime.currentRecord).toBeNull()
    expect(state.runtime.taskId).toBeNull()
    expect(state.runtime.controlAvailability).toEqual({ startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false })
  })

  it('保留页面已加载的头像地址供扩展直接复用', () => {
    const state = boardStateFromObservation({
      status: 'AUTHENTICATED',
      profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', headline: null, title: null, companyName: null, location: null, avatarUrl: 'https://media.licdn.com/dms/image/x.jpg' },
    }, observedAt)
    const account = state.runtime.account as Record<string, unknown>
    expect(account.avatarAvailable).toBe(true)
    expect(buildAccountView(account, state.runtime.browser).avatarUrl).toBe('https://media.licdn.com/dms/image/x.jpg')
  })

  it('页面没有头像时不编造地址', () => {
    const state = boardStateFromObservation({
      status: 'AUTHENTICATED',
      profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者', avatarUrl: null },
    }, observedAt)
    const account = state.runtime.account as Record<string, unknown>
    expect(account.avatarAvailable).toBe(false)
    expect(buildAccountView(account, state.runtime.browser).avatarUrl).toBeNull()
  })

  it('非 LinkedIn CDN 或非 https 的头像地址一律丢弃', () => {
    for (const avatarUrl of ['https://evil.example/x.jpg', 'http://media.licdn.com/x.jpg', 'javascript:alert(1)', 'https://licdn.com.evil.example/x.jpg']) {
      const state = boardStateFromObservation({
        status: 'AUTHENTICATED',
        profileUrl: 'https://www.linkedin.com/in/real-user/',
        account: { fullName: '真实登录者', avatarUrl },
      }, observedAt)
      expect(buildAccountView(state.runtime.account, state.runtime.browser).avatarUrl).toBeNull()
    }
  })
})
