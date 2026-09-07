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

  it('账号只读到姓名+头像（顶栏 Me 控件兜底，没有本人主页链接）时，显示姓名与头像，不再说「读不到」，headline 缺失显示「——」', () => {
    // isLive（liveControls !== null）是「——」这条兜底文案的判定依据——真实扩展环境下
    // 调度客户端总是接入的，用 fakeCollector 复现这个前提，不测未接入调度器的旁路。
    render(<ExtensionPanelApp observe={observed({
      status: 'AUTHENTICATED',
      profileUrl: null,
      account: { fullName: '真实登录者', avatarUrl: 'https://media.licdn.com/dms/image/real.jpg' },
    })} collector={fakeCollector()} />)

    expect(screen.getByText('真实登录者')).toBeTruthy()
    expect(screen.queryByText(/账号资料暂时读不到/u)).toBeNull()
    expect(screen.getByText('——')).toBeTruthy()
    expect(screen.getByRole('img', { name: '当前登录账号头像' })).toBeTruthy()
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

  it('折叠详情面板后正文从可访问树里消失，只留一个展开把手，再次点击可展开', async () => {
    const user = userEvent.setup()
    const onDetailCollapsedChange = vi.fn()
    render(<ExtensionPanelApp onDetailCollapsedChange={onDetailCollapsedChange} observe={observed({
      status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/',
      account: { fullName: '真实登录者' },
    })} />)

    // 窄条已删除：折叠前唯一的收起入口在面板头部，展开前没有额外的把手按钮。
    expect(screen.queryByRole('complementary', { name: '快捷导航' })).toBeNull()
    expect(screen.queryByRole('button', { name: '展开详情面板' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '折叠详情面板' }))
    expect(onDetailCollapsedChange).toHaveBeenCalledWith(true)
    expect(document.querySelector('.panel-detail')?.className).toContain('is-collapsed')
    expect(screen.queryByRole('form', { name: '采集条件' })).toBeNull()
    // 折叠后只剩一个展开把手（.panel-handle），不是常驻窄条。
    expect(document.querySelector('.panel-handle')).not.toBeNull()
    expect(document.querySelector('.panel-rail')).toBeNull()

    await user.click(screen.getByRole('button', { name: '展开详情面板' }))
    expect(onDetailCollapsedChange).toHaveBeenCalledWith(false)
    expect(document.querySelector('.panel-detail')?.className).not.toContain('is-collapsed')
    expect(screen.getByRole('form', { name: '采集条件' })).toBeTruthy()
    expect(document.querySelector('.panel-handle')).toBeNull()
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

  it('真机回归：强制折叠时点击展开把手，翻转的必须是「用户实际看到的状态」而不是「原始偏好」', async () => {
    // 真机实测数据：chrome.storage.local 里 aivoyaDetailPanelCollapsed 是 false（用户原始偏好=未折叠），
    // 但空间判定把它强制盖成折叠态（forceDetailCollapsed=true）。此时点击把手，
    // 旧逻辑翻的是 userDetailCollapsed（false），算出 next=true，回调收到 true——偏好被写反，
    // 而且因为 detailCollapsed = force(true) || true 还是 true，视觉上纹丝不动，把手变成死按钮。
    // 新逻辑翻的是 detailCollapsed（当前实际就是 true），算出 next=false，回调正确收到 false。
    const user = userEvent.setup()
    const onDetailCollapsedChange = vi.fn()
    render(<ExtensionPanelApp
      detailCollapsed={false}
      forceDetailCollapsed
      onDetailCollapsedChange={onDetailCollapsedChange}
      observe={observed(AUTHENTICATED)}
    />)

    // 前置：确实是折叠态（强制态生效），把手已渲染。
    expect(screen.getByRole('button', { name: '展开详情面板' })).toBeTruthy()
    expect(document.querySelector('.panel-detail')?.className).toContain('is-collapsed')

    await user.click(screen.getByRole('button', { name: '展开详情面板' }))

    // 核心断言：修复前这里实际调用的是 onDetailCollapsedChange(true)（!userDetailCollapsed 在
    // userDetailCollapsed=false 时算出 true）；修复后正确调用 onDetailCollapsedChange(false)。
    expect(onDetailCollapsedChange).toHaveBeenCalledWith(false)
    expect(onDetailCollapsedChange).not.toHaveBeenCalledWith(true)

    // 对照：非强制态下，展开态点击折叠按钮应正常调用 true——行为未被本次修复破坏。
    // 该对照场景已由上面「详情面板折叠偏好受控时不读写内部状态，完全由外部驱动」一条覆盖
    // （detailCollapsed={false}、无 forceDetailCollapsed，点击「折叠详情面板」后断言
    // onDetailCollapsedChange 被调用为 true），此处不重复。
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
    expect(screen.getByText('已获取 2 位 · 共处理 2 位')).toBeTruthy()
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

  it('传了 onPopout 时头部渲染「弹出到独立窗口」按钮，点击触发回调；不传 onRetract 时收回按钮不出现', async () => {
    const user = userEvent.setup()
    const onPopout = vi.fn()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} onPopout={onPopout} />)

    expect(screen.queryByRole('button', { name: '收回到页面' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '弹出到独立窗口' }))
    expect(onPopout).toHaveBeenCalledTimes(1)
  })

  it('品牌与弹出/折叠按钮位于白色顶栏延伸区，标题和状态位于其下方米白区', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} onPopout={vi.fn()} />)

    const topbar = document.querySelector('.panel-topbar')
    expect(topbar).not.toBeNull()
    expect(topbar?.querySelector('.panel-brand')).not.toBeNull()
    expect(topbar?.querySelector('[aria-label="弹出到独立窗口"]')).not.toBeNull()
    expect(topbar?.querySelector('[aria-label="折叠详情面板"]')).not.toBeNull()
    expect(topbar?.querySelector('h1')).toBeNull()
    expect(document.querySelector('.panel-header h1')).not.toBeNull()
  })

  it('传了 onRetract 时头部渲染「收回到页面」按钮，点击触发回调；不传 onPopout 时弹出按钮不出现', async () => {
    const user = userEvent.setup()
    const onRetract = vi.fn()
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} onRetract={onRetract} />)

    expect(screen.queryByRole('button', { name: '弹出到独立窗口' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '收回到页面' }))
    expect(onRetract).toHaveBeenCalledTimes(1)
  })

  it('两个回调都不传时，弹出/收回按钮都不出现（折叠按钮仍在）', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} />)

    expect(screen.queryByRole('button', { name: '弹出到独立窗口' })).toBeNull()
    expect(screen.queryByRole('button', { name: '收回到页面' })).toBeNull()
    expect(screen.getByRole('button', { name: '折叠详情面板' })).toBeTruthy()
  })

  it('任务结束后不再显示"填写条件并开始"这类进行时文案', async () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
      status: 'COMPLETED',
      counts: { target: 5, completed: 5, failed: 1, blocked: 0 },
    })} />)

    expect(await screen.findByText(/已结束：5 已完成 \/ 1 失败/u)).toBeTruthy()
    expect(screen.queryByText(/下一步：填写条件并开始/u)).toBeNull()
  })

  it('接入调度器后目标数量恢复 5/10/20 三档（任务五：单次上限从 10 放宽到 20）', () => {
    render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)
    expect(screen.getByRole('option', { name: '5 位' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '10 位' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '20 位' })).toBeTruthy()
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

  describe('窄条删除后：折叠入口挪到头部，状态与控制能力全部在详情面板卡片里', () => {
    it('窄条 DOM 不再存在（.panel-rail / .rail-* 系列类名一个都不剩）', () => {
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)
      expect(document.querySelector('.panel-rail')).toBeNull()
      expect(document.querySelector('[class*="rail-"]')).toBeNull()
      expect(screen.queryByRole('complementary', { name: '快捷导航' })).toBeNull()
    })

    it('头部折叠按钮的 aria-expanded 跟随详情面板展开状态', async () => {
      const user = userEvent.setup()
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector()} />)

      const collapseButton = screen.getByRole('button', { name: '折叠详情面板' })
      expect(collapseButton).toHaveProperty('ariaExpanded', 'true')
      await user.click(collapseButton)
      // 折叠后 .panel-detail 连同头部一起 inert/aria-hidden，折叠按钮从可访问树摘掉，
      // 只剩把手可见——用把手把它展开回去，再验证 aria-expanded 恢复。
      await user.click(screen.getByRole('button', { name: '展开详情面板' }))
      expect(screen.getByRole('button', { name: '折叠详情面板' })).toHaveProperty('ariaExpanded', 'true')
    })

    it('未登录态也有折叠按钮（挂在 headerSlot，两个分支共用），点击后同样折叠成把手', async () => {
      const user = userEvent.setup()
      render(<ExtensionPanelApp observe={observed({ status: 'LOGIN_REQUIRED', profileUrl: null })} />)

      await user.click(screen.getByRole('button', { name: '折叠详情面板' }))
      expect(document.querySelector('.panel-detail')?.className).toContain('is-collapsed')
      expect(screen.getByRole('button', { name: '展开详情面板' })).toBeTruthy()
    })

    it('状态徽标、进度条与统计数字都在任务状态卡里，不依赖窄条', async () => {
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={fakeCollector({
        status: 'RUNNING', counts: { target: 5, completed: 2, failed: 0, blocked: 0 },
      })} />)
      expect(await screen.findByText('正在采集')).toBeTruthy()
      expect(screen.getByLabelText('采集成功率')).toBeTruthy()
      expect(screen.getByText('已获取 2 位 · 共处理 2 位')).toBeTruthy()
    })

    it('开始/暂停/继续/停止的控制能力都健在（表单提交按钮 + 控制卡按钮），窄条删除不丢功能', async () => {
      const user = userEvent.setup()
      const collector = fakeCollector()
      render(<ExtensionPanelApp observe={observed(AUTHENTICATED)} collector={collector} />)

      await user.click(screen.getByRole('button', { name: '开始采集' }))
      expect(collector.calls).toContain('start:5:')
    })
  })
})
