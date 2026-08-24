// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProductManualPanel } from './ProductManualPanel'
import type { EvidenceSource } from '@/data/mock'

// framer-motion 在 jsdom 下渲染为普通元素即可，避免动画副作用与 unknown prop 警告
const stripMotion = (props: Record<string, unknown>) => {
  const { initial, animate, transition, exit, whileHover, whileTap, ...rest } = props
  void initial
  void animate
  void transition
  void exit
  void whileHover
  void whileTap
  return rest
}
vi.mock('framer-motion', () => ({
  motion: {
    li: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => (
      <li {...stripMotion(props)}>{children}</li>
    ),
  },
}))

const toastInfo = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({
  toast: { info: toastInfo },
}))

const PDF_A: EvidenceSource = { id: 'handbook', file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.12' }
const PDF_B: EvidenceSource = { id: 'handbook2', file: '《精冲工艺产品手册.pdf》', type: 'pdf', locator: 'P.18' }
const PDF_NO_LOC: EvidenceSource = { id: 'iatf', file: '《IATF16949 证书扫描件.pdf》', type: 'pdf' }
const VIDEO: EvidenceSource = { id: 'video', file: '企业官网介绍视频', type: 'video', locator: '00:42 帧' }
const RECORD: EvidenceSource = { id: 'customs', file: '海关出口记录 2023-2024', type: 'record' }

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ProductManualPanel — 第一性原理', () => {
  it('给定 PDF 档案，渲染对应数量卡片并展示文件名与 locator', () => {
    render(<ProductManualPanel sources={[PDF_A, PDF_NO_LOC]} />)

    // 两张 PDF 卡片
    const buttons = screen.getAllByRole('button', { name: /查看\/下载/ })
    expect(buttons).toHaveLength(2)

    // 文件名
    expect(screen.getByText('《精冲工艺产品手册.pdf》')).toBeTruthy()
    expect(screen.getByText('《IATF16949 证书扫描件.pdf》')).toBeTruthy()
    // locator
    expect(screen.getByText('P.12')).toBeTruthy()
  })

  it('只渲染 pdf 类型：混合 pdf+video+record 时 video/record 不出现在手册区', () => {
    render(<ProductManualPanel sources={[PDF_A, VIDEO, RECORD]} />)

    // 只有 1 张手册卡片（仅 pdf）
    expect(screen.getAllByRole('button', { name: /查看\/下载/ })).toHaveLength(1)
    expect(screen.getByText('《精冲工艺产品手册.pdf》')).toBeTruthy()
    // video / record 文件名不出现
    expect(screen.queryByText('企业官网介绍视频')).toBeNull()
    expect(screen.queryByText('海关出口记录 2023-2024')).toBeNull()
  })

  it('查看/下载按钮存在且可点击，触发 onView handler', async () => {
    const onView = vi.fn()
    const user = userEvent.setup()
    render(<ProductManualPanel sources={[PDF_A]} onView={onView} />)

    await user.click(screen.getByRole('button', { name: /查看\/下载/ }))
    expect(onView).toHaveBeenCalledTimes(1)
    expect(onView).toHaveBeenCalledWith(PDF_A)
  })

  it('未传 onView 时点击打开真实档案查看器(含文件名与定位)', async () => {
    const user = userEvent.setup()
    render(<ProductManualPanel sources={[PDF_A]} />)

    await user.click(screen.getByRole('button', { name: /查看\/下载/ }))
    // 真实查看器弹窗:标题 + 文件名 + 引用定位
    expect(screen.getByText('档案查看')).toBeTruthy()
    expect(screen.getAllByText('《精冲工艺产品手册.pdf》').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(/引用定位/)).toBeTruthy()
    // 关闭后弹窗消失
    await user.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByText('档案查看')).toBeNull()
  })
})

describe('ProductManualPanel — 对抗性', () => {
  it('空档案列表显示空状态，不崩溃', () => {
    render(<ProductManualPanel sources={[]} />)
    expect(screen.getByText('暂无产品手册')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /查看\/下载/ })).toBeNull()
  })

  it('全部为非 pdf 时也显示空状态', () => {
    render(<ProductManualPanel sources={[VIDEO, RECORD]} />)
    expect(screen.getByText('暂无产品手册')).toBeTruthy()
  })

  it('缺 locator 字段的卡片正常渲染，不显示页码，不报错', () => {
    render(<ProductManualPanel sources={[PDF_NO_LOC]} />)
    expect(screen.getByText('《IATF16949 证书扫描件.pdf》')).toBeTruthy()
    // 没有 locator，不应出现 P.xx 页码标签
    expect(screen.queryByText(/^P\.\d+$/)).toBeNull()
    expect(screen.getByRole('button', { name: /查看\/下载/ })).toBeTruthy()
  })

  it('文件名超长/特殊字符不抛错', () => {
    const weird: EvidenceSource = {
      id: 'weird',
      file: '《' + '超长文件名'.repeat(40) + '<>&"\'\\/.pdf》',
      type: 'pdf',
      locator: 'P.999',
    }
    expect(() => render(<ProductManualPanel sources={[weird]} />)).not.toThrow()
    expect(screen.getByRole('button', { name: /查看\/下载/ })).toBeTruthy()
  })

  it('同名文件多条（handbook + handbook2）都渲染且无 key 冲突', () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ProductManualPanel sources={[PDF_A, PDF_B]} />)

    // 两张卡片都在（同名文件名出现两次）
    expect(screen.getAllByText('《精冲工艺产品手册.pdf》')).toHaveLength(2)
    expect(screen.getByText('P.12')).toBeTruthy()
    expect(screen.getByText('P.18')).toBeTruthy()

    // 没有 React key 警告
    const keyWarn = warn.mock.calls.some((c) =>
      String(c[0]).includes('same key') || String(c[0]).includes('unique "key"'),
    )
    expect(keyWarn).toBe(false)
    warn.mockRestore()
  })
})
