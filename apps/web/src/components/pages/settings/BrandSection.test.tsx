// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrandSection } from './BrandSection'
import { setSession } from '@/lib/team/session'

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}))

vi.mock('sonner', () => ({ toast }))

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

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('BrandSection', () => {
  it('只用真实会话姓名替换签名占位符，无职位数据时保留原文', async () => {
    setSession({
      userId: '11111111-1111-4111-8111-111111111111',
      email: 'real@example.com',
      displayName: '真实用户',
      role: 'admin',
      functions: [],
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      id: '22222222-2222-4222-8222-222222222222',
      version: 1,
      companyName: '库中公司', nameEn: 'Stored', site: 'stored.example', business: '业务', address: '地址',
      signature: '{姓名}\n{职位}',
    }))))

    render(<BrandSection />)

    expect(await screen.findByText('真实用户')).toBeTruthy()
    expect(screen.getByText('{职位}')).toBeTruthy()
  })

  it('loads persisted brand fields instead of showing hardcoded company data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      id: '11111111-1111-4111-8111-111111111111',
      version: 4,
      companyName: '库中公司',
      nameEn: 'Stored Company',
      site: 'stored.example',
      business: 'Stored business',
      address: 'Stored address',
      signature: 'Stored signature',
    }), { headers: { 'Content-Type': 'application/json' } })))

    render(<BrandSection />)

    expect(await screen.findByDisplayValue('库中公司')).toBeTruthy()
    expect(screen.getByDisplayValue('Stored Company')).toBeTruthy()
    expect(screen.getByDisplayValue('Stored signature')).toBeTruthy()
    expect(screen.queryByDisplayValue('宁波精成汽车部件有限公司')).toBeNull()
  })

  it('treats an empty 200 body as "no profile yet", not a read failure', async () => {
    // 生产上这个租户没有品牌资料，接口返回 200 且 body 长度为零。
    // 之前 response.json() 会抛 SyntaxError，界面显示成「品牌资料暂不可读取」——
    // 把「还没填过」说成了「读不出来」。
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 200 })))

    render(<BrandSection />)

    expect(await screen.findByLabelText('公司名称')).toHaveProperty('value', '')
    expect(screen.queryByText(/品牌资料暂不可读取/)).toBeNull()
  })

  it('says the signature is required when the write is rejected as invalid', async () => {
    // 签名在 canonical store 里是必填（voice 非空）。而页面有两个独立的保存按钮，
    // 用「保存」只提交公司信息时签名仍是空的 —— 必然 400。
    // 之前这里提示「接口暂不可用」，用户会去等它恢复，而实际要做的是补签名。
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify({ code: 'VALIDATION_FAILED' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<BrandSection />)

    await user.type(await screen.findByLabelText('公司名称'), '真实公司')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      '未保存', { description: expect.stringContaining('签名不能为空') },
    ))
    expect(toast.error).not.toHaveBeenCalledWith('暂不可保存', expect.any(Object))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('does not show a saved toast when the write endpoint is unavailable', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') return new Response('{}', { status: 503 })
      return new Response('null', { headers: { 'Content-Type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<BrandSection />)

    const company = await screen.findByLabelText('公司名称')
    await user.type(company, '真实公司')
    await user.type(screen.getByLabelText('英文名'), 'Real Company')
    await user.type(screen.getByLabelText('官网'), 'real.example')
    await user.type(screen.getByLabelText('主营'), 'Real business')
    await user.type(screen.getByLabelText('地址'), 'Real address')
    await user.type(screen.getByLabelText(/模板源码/), 'Real signature')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      '暂不可保存', expect.any(Object),
    ))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
