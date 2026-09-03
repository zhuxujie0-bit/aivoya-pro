import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { IDLE_COLLECTOR_STATE, type CollectorClient, type CollectorState } from './collector-client'
import { ExtensionPanelApp } from './ExtensionPanelApp'
import type { PageObservation } from './page-observation'

afterEach(cleanup)
afterEach(() => window.history.pushState({}, '', '/'))

const observed = (observation: PageObservation) => () => observation

const AUTHENTICATED: PageObservation = {
  status: 'AUTHENTICATED',
  profileUrl: 'https://www.linkedin.com/in/real-user/',
  account: { fullName: '真实登录者' },
}

/** 假的调度客户端：面板只通过这五个方法与 service worker 打交道。 */
function fakeCollector(state: Partial<CollectorState> = {}): CollectorClient & { calls: string[] } {
  const snapshot: CollectorState = { ...IDLE_COLLECTOR_STATE, ...state }
  const calls: string[] = []
  const record = (name: string) => { calls.push(name); return Promise.resolve(snapshot) }
  return {
    calls,
    getState: () => Promise.resolve(snapshot),
    start: (targetCount: number, keyword?: string) => record(`start:${targetCount}:${keyword ?? ''}`),
    pause: () => record('pause'),
    resume: () => record('resume'),
    stop: () => record('stop'),
  }
}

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

  it('折叠详情面板后正文从可访问树里消失，但窄条一直在，再次点击可展开', async () => {
    const user = userEvent.setup()
    const onDetailCollapsedChange = vi.fn()
    render(<ExtensionPanelApp onDetailCollapsedChange={onDetailCollapsedChange} observe={observed({
      status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者' },
    })} />)

    expect(screen.getByRole('complementary', { name: '快捷导航' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '折叠详情面板' }))
    expect(onDetailCollapsedChange).toHaveBeenCalledWith(true)
    expect(document.querySelector('.panel-detail')?.className).toContain('is-collapsed')
    expect(screen.queryByRole('form', { name: '采集条件' })).toBeNull()
    // 窄条永不消失——它本身就是旧版「收起成浮标」的替代品。
    expect(screen.getByRole('complementary', { name: '快捷导航' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '展开详情面板' }))
    expect(onDetailCollapsedChange).toHaveBeenCalledWith(false)
    expect(document.querySelector('.panel-detail')?.className).not.toContain('is-collapsed')
    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
  })

  it('详情面板折叠偏好受控时不读写内部状态，完全由外部驱动', async () => {
    const user = userEvent.setup()
    const onDetailCollapsedChange = vi.fn()
    render(<ExtensionPanelApp
      detailCollapsed={false}
      onDetailCollapsedChange={onDetailCollapsedChange}
      observe={observed(AUTHENTICATED)}
    />)

    await user.click(screen.getByRole('button', { name: '折叠详情面板' }))
    expect(onDetailCollapsedChange).toHaveBeenCalledWith(true)
    // 受控模式下，不传入新的 detailCollapsed 之前视觉上不会自己变——上面已经证明回调触发即可。
  })

  it('forceDetailCollapsed 为 true 时详情面板强制隐藏，不覆盖用户偏好', () => {
    const onDetailCollapsedChange = vi.fn()
    const { rerender } = render(<ExtensionPanelApp
      detailCollapsed={false}
      forceDetailCollapsed
      onDetailCollapsedChange={onDetailCollapsedChange}
      observe={observed(AUTHENTICATED)}
    />)
    expect(screen.queryByRole('form', { name: '采集条件' })).toBeNull()
    expect(document.querySelector('.panel-detail')?.className).toContain('is-collapsed')

    // 空隙恢复：forceDetailCollapsed 撤销后，回到用户本来存的偏好（false=展开）。
    rerender(<ExtensionPanelApp
      detailCollapsed={false}
      forceDetailCollapsed={false}
      onDetailCollapsedChange={onDetailCollapsedChange}
      observe={observed(AUTHENTICATED)}
    />)
    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
  })

  it('路由变化事件会重新读取登录态', () => {
    // 挂载时 observe() 会被调用两次（useState 惰性初始值一次、挂载副作用 refresh() 一次），
    // 真实同步实现幂等所以无所谓，但这里用 mock 区分前后状态就要覆盖两次调用。
    const observe = vi.fn<() => PageObservation>()
      .mockReturnValueOnce({ status: 'LOGIN_REQUIRED', profileUrl: null })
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

  it('接入调度器后开始采集按钮真的可用，并按表单目标数量下发任务', async () => {
    const user = userEvent.setup()
    const collector = fakeCollector()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={collector} />)

    const start = screen.getByRole('button', { name: '开始采集' })
    expect(start).toHaveProperty('disabled', false)
    expect(screen.queryByText(/采集控制器尚未接入/u)).toBeNull()

    await user.selectOptions(screen.getByLabelText('目标数量'), '10')
    await user.click(start)
    expect(collector.calls).toContain('start:10:')
  })

  it('看板实时显示正在做什么、计数与执行日志', async () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
      status: 'RUNNING',
      currentStep: 'READ_PROFILE',
      currentStepLabel: '正在读取资料页',
      currentProfileUrl: 'https://www.linkedin.com/in/one/',
      counts: { target: 5, completed: 2, failed: 0, blocked: 0 },
      records: [{ profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号', currentCompany: '某公司', collectedAt: '2026-09-03T01:00:00.000Z' }],
      log: [
        { at: '2026-09-03T01:00:02.000Z', step: 'READ_PROFILE', status: 'OK', note: '已保存：一号' },
        { at: '2026-09-03T01:00:01.000Z', step: 'OPEN_PROFILE', status: 'OK', note: null },
      ],
    })} />)

    expect(await screen.findByText(/正在读取资料页/u)).toBeTruthy()
    expect(screen.getByText('正在采集')).toBeTruthy()
    expect(screen.getByText('2 / 5 位')).toBeTruthy()
    expect(screen.getByLabelText('执行日志列表')).toBeTruthy()
    expect(screen.getByText('已保存：一号')).toBeTruthy()
    expect(screen.getAllByText('一号').length).toBeGreaterThan(0)
  })

  it('运行中可暂停可停止，暂停后可继续', async () => {
    const user = userEvent.setup()
    const running = fakeCollector({ status: 'RUNNING', counts: { target: 5, completed: 0, failed: 0, blocked: 0 } })
    const { unmount } = render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={running} />)

    const pause = await screen.findByRole('button', { name: '暂停' })
    expect(pause).toHaveProperty('disabled', false)
    expect(screen.getByRole('button', { name: '继续' })).toHaveProperty('disabled', true)
    await user.click(pause)
    expect(running.calls).toContain('pause')
    await user.click(screen.getByRole('button', { name: '停止' }))
    expect(running.calls).toContain('stop')
    unmount()

    const paused = fakeCollector({ status: 'PAUSED', counts: { target: 5, completed: 1, failed: 0, blocked: 0 } })
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={paused} />)
    const resume = await screen.findByRole('button', { name: '继续' })
    expect(resume).toHaveProperty('disabled', false)
    await user.click(resume)
    expect(paused.calls).toContain('resume')
  })

  it('被阻断时明确显示原因，不给自动重试入口', async () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
      status: 'BLOCKED',
      blockedReason: 'SECURITY_CHECK',
      blockedLabel: '需要你完成安全验证',
      counts: { target: 5, completed: 0, failed: 0, blocked: 1 },
    })} />)

    expect(await screen.findByText(/需要你完成安全验证/u)).toBeTruthy()
    expect(screen.getByText('需要人工处理')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /重试|绕过|跳过/u })).toBeNull()
  })

  it('未接入调度器时保持只读，不出现暂停继续停止按钮', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={null} />)
    expect(screen.getByRole('button', { name: '开始采集' })).toHaveProperty('disabled', true)
    expect(screen.queryByRole('button', { name: '暂停' })).toBeNull()
    expect(screen.queryByLabelText('执行日志列表')).toBeNull()
  })

  it('扩展不再管理专注登录状态，任何时候都不出现专注登录/退出专注按钮', async () => {
    const user = userEvent.setup()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)

    expect(screen.queryByRole('button', { name: /专注登录|退出专注/u })).toBeNull()
    await user.click(screen.getByRole('button', { name: '折叠详情面板' }))
    await user.click(screen.getByRole('button', { name: '展开详情面板' }))
    expect(screen.queryByRole('button', { name: /专注登录|退出专注/u })).toBeNull()
  })

  it('开始采集后回显本轮搜索条件，来自当前 LinkedIn 搜索结果页 URL', async () => {
    const user = userEvent.setup()
    window.history.pushState({}, '', '/search/results/people/?keywords=%E9%87%87%E8%B4%AD&title=manager')
    const collector = fakeCollector()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={collector} />)

    expect(screen.queryByText(/本轮搜索条件/u)).toBeNull()
    await user.click(screen.getByRole('button', { name: '开始采集' }))

    const label = await screen.findByText(/本轮搜索条件/u)
    expect(label.textContent).toContain('采购')
    expect(label.textContent).toContain('manager')
  })

  it('布局方案选择器渲染四种方案（含独立弹窗），且可切换', async () => {
    const user = userEvent.setup()
    const onLayoutModeChange = vi.fn()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} layoutMode="OVERLAY" onLayoutModeChange={onLayoutModeChange} />)

    const select = screen.getByLabelText('布局方案') as HTMLSelectElement
    expect(select.value).toBe('OVERLAY')
    expect(within(select).getAllByRole('option').length).toBe(4)
    expect(within(select).getByRole('option', { name: /独立弹窗/u })).toBeTruthy()

    await user.selectOptions(select, 'SIDE_PANEL')
    expect(onLayoutModeChange).toHaveBeenCalledWith('SIDE_PANEL')

    await user.selectOptions(select, 'POPUP')
    expect(onLayoutModeChange).toHaveBeenCalledWith('POPUP')
  })

  it('任务结束后不再显示"填写条件并开始"这类进行时文案', async () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
      status: 'COMPLETED',
      counts: { target: 5, completed: 5, failed: 1, blocked: 0 },
    })} />)

    expect(await screen.findByText(/已结束：5 已完成 \/ 1 失败/u)).toBeTruthy()
    expect(screen.queryByText(/下一步：填写条件并开始/u)).toBeNull()
  })

  it('接入调度器后目标数量只有 5/10，没有 20 位选项', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)
    expect(screen.queryByRole('option', { name: '20 位' })).toBeNull()
    expect(screen.getByRole('option', { name: '5 位' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '10 位' })).toBeTruthy()
  })

  it('接入调度器后不提供选择性勾选，如实说明全量采集且不猜测', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)

    // 全量采集指令下，勾不生效的开关比不提供更糟：不渲染任何采集内容复选框。
    expect(document.querySelectorAll('.scope-fieldset input[type="checkbox"]')).toHaveLength(0)
    expect(screen.getByText(/全量采集/u)).toBeTruthy()
    expect(screen.getByText(/读不到的字段如实留空，不猜测/u)).toBeTruthy()
    expect(screen.queryByText('即将支持')).toBeNull()
  })

  it('接入调度器后仍保留关键词输入用于自动搜索，但没有职位/地区', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)

    expect(screen.getByLabelText('关键词')).toBeTruthy()
    expect(screen.queryByLabelText('职位')).toBeNull()
    expect(screen.queryByLabelText('地区')).toBeNull()
    expect(screen.getByText(/自动帮你跳转到领英搜索结果页/u)).toBeTruthy()
    expect(screen.getByText(/留空则维持现状，采集你已经在右侧页面搜过的结果/u)).toBeTruthy()
  })

  it('填写关键词后点开始，会带上关键词下发任务并回显本轮搜索条件为「自动搜索」', async () => {
    const user = userEvent.setup()
    const collector = fakeCollector()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={collector} />)

    await user.type(screen.getByLabelText('关键词'), '工业自动化')
    await user.click(screen.getByRole('button', { name: '开始采集' }))

    expect(collector.calls).toContain('start:5:工业自动化')
    const label = await screen.findByText(/本轮搜索条件/u)
    expect(label.textContent).toContain('工业自动化')
    expect(label.textContent).toContain('自动搜索')
  })

  it('不填关键词点开始，仍然维持采集当前页面的原行为', async () => {
    const user = userEvent.setup()
    window.history.pushState({}, '', '/search/results/people/?keywords=%E9%87%87%E8%B4%AD')
    const collector = fakeCollector()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={collector} />)

    await user.click(screen.getByRole('button', { name: '开始采集' }))

    expect(collector.calls).toContain('start:5:')
    const label = await screen.findByText(/本轮搜索条件/u)
    expect(label.textContent).toContain('采购')
    expect(label.textContent).not.toContain('自动搜索')
  })

  it('结果超过 8 条时提供"查看全部"，点击后展开全部并可收起', async () => {
    const user = userEvent.setup()
    const records = Array.from({ length: 9 }, (_, index) => ({
      profileUrl: `https://www.linkedin.com/in/person-${index}/`,
      fullName: `联系人${index}`,
      currentCompany: `某公司${index}`,
      collectedAt: '2026-09-03T01:00:00.000Z',
    }))
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
      status: 'COMPLETED',
      counts: { target: 9, completed: 9, failed: 0, blocked: 0 },
      records,
    })} />)

    expect(await screen.findByRole('button', { name: '查看全部（9）' })).toBeTruthy()
    const recentCard = document.querySelector('.recent-card')
    if (!recentCard) throw new Error('未找到 .recent-card')
    expect(within(recentCard as HTMLElement).getAllByText(/^某公司\d$/u)).toHaveLength(8)

    await user.click(screen.getByRole('button', { name: '查看全部（9）' }))
    expect(within(recentCard as HTMLElement).getAllByText(/^某公司\d$/u)).toHaveLength(9)
    expect(screen.getByRole('button', { name: '收起' })).toBeTruthy()
  })

  describe('窄条：状态圆点、进度数字与开始暂停停止', () => {
    it('空闲态是灰色圆点，进度显示 0/目标数量', () => {
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })
      expect(within(rail).getByRole('status', { name: '空闲' })).toBeTruthy()
      expect(within(rail).getByLabelText('采集进度 0 / 0')).toBeTruthy()
    })

    it('运行中是蓝色圆点（正在采集），进度回显已完成 / 目标', async () => {
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
        status: 'RUNNING', counts: { target: 5, completed: 2, failed: 0, blocked: 0 },
      })} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })
      // 轮询状态是异步落地的（IDLE_COLLECTOR_STATE 先渲染一帧），用 findBy 等它稳定下来。
      expect(await within(rail).findByRole('status', { name: '正在采集' })).toBeTruthy()
      expect(within(rail).getByLabelText('采集进度 2 / 5')).toBeTruthy()
    })

    it('被阻断时是红色圆点，文案说明需要人工处理', async () => {
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
        status: 'BLOCKED', blockedReason: 'SECURITY_CHECK', counts: { target: 5, completed: 0, failed: 0, blocked: 1 },
      })} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })
      expect(await within(rail).findByRole('status', { name: '已阻断，需要人工处理' })).toBeTruthy()
    })

    it('窄条的开始/暂停/停止按钮可用性跟随 canStart/canPause/canStop', async () => {
      const user = userEvent.setup()
      const running = fakeCollector({ status: 'RUNNING', counts: { target: 5, completed: 0, failed: 0, blocked: 0 } })
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={running} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })

      // 进度数字从初始 0/0 变成真实值，标志着轮询状态已经落地，此时再判断按钮可用性才准。
      await within(rail).findByLabelText('采集进度 0 / 5')
      expect(within(rail).getByRole('button', { name: '快捷开始采集' })).toHaveProperty('disabled', true)
      expect(within(rail).getByRole('button', { name: '快捷暂停采集' })).toHaveProperty('disabled', false)
      expect(within(rail).getByRole('button', { name: '快捷停止采集' })).toHaveProperty('disabled', false)

      await user.click(within(rail).getByRole('button', { name: '快捷停止采集' }))
      expect(running.calls).toContain('stop')
    })

    it('已暂停时窄条的「开始」按钮其实是继续，点击调用 onResume', async () => {
      const user = userEvent.setup()
      const paused = fakeCollector({ status: 'PAUSED', counts: { target: 5, completed: 1, failed: 0, blocked: 0 } })
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={paused} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })

      await within(rail).findByLabelText('采集进度 1 / 5')
      const play = within(rail).getByRole('button', { name: '快捷继续采集' })
      expect(play).toHaveProperty('disabled', false)
      await user.click(play)
      expect(paused.calls).toContain('resume')
    })

    it('空闲态点窄条的「开始」按钮，用默认数量、不带关键词下发任务', async () => {
      const user = userEvent.setup()
      const collector = fakeCollector()
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={collector} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })

      await user.click(within(rail).getByRole('button', { name: '快捷开始采集' }))
      expect(collector.calls).toContain('start:5:')
    })

    it('未登录时窄条的任务控制按钮全部禁用，即便调度器已接入', () => {
      render(<ExtensionPanelApp observe={observed({ status: 'LOGIN_REQUIRED', profileUrl: null })} collector={fakeCollector()} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })

      expect(within(rail).getByRole('button', { name: '快捷开始采集' })).toHaveProperty('disabled', true)
      expect(within(rail).getByRole('button', { name: '快捷暂停采集' })).toHaveProperty('disabled', true)
      expect(within(rail).getByRole('button', { name: '快捷停止采集' })).toHaveProperty('disabled', true)
    })

    it('未接入调度器时窄条的任务控制按钮全部禁用', () => {
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={null} />)
      const rail = screen.getByRole('complementary', { name: '快捷导航' })

      expect(within(rail).getByRole('button', { name: '快捷开始采集' })).toHaveProperty('disabled', true)
      expect(within(rail).getByRole('button', { name: '快捷暂停采集' })).toHaveProperty('disabled', true)
      expect(within(rail).getByRole('button', { name: '快捷停止采集' })).toHaveProperty('disabled', true)
    })
  })
})
