// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SearchHero } from './SearchHero'

const firstPrompt = '墨西哥汽配经销商，有中国采购记录'
const nextPrompt = '德国工业自动化设备经销商，寻找控制系统供应商'
let reduceMotion = false

function advance(ms = 12_000) {
  act(() => vi.advanceTimersByTime(ms))
}

function showHero() {
  const props = { value: 'My own query 客户原文', onChange: vi.fn(), onGenerate: vi.fn(), compact: false }
  const view = render(<SearchHero {...props} />)
  return { ...view, props }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  reduceMotion = false
  vi.stubGlobal('matchMedia', vi.fn((media: string) => ({
    matches: reduceMotion && media === '(prefers-reduced-motion: reduce)',
    media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('search example rotation', () => {
  it('cycles all four examples without changing the current query or generating a search', () => {
    const { props } = showHero()
    expect(screen.getByRole('button', { name: new RegExp(firstPrompt) })).toBeTruthy()
    advance(11_999)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    advance(1)
    expect(screen.getByRole('button', { name: new RegExp(nextPrompt) })).toBeTruthy()
    expect(screen.queryByText(firstPrompt)).toBeNull()
    expect(screen.getByRole('textbox')).toHaveProperty('value', props.value)
    expect(props.onChange).not.toHaveBeenCalled()
    expect(props.onGenerate).not.toHaveBeenCalled()
    advance()
    expect(screen.getByRole('button', { name: new RegExp(firstPrompt) })).toBeTruthy()
  })

  it('keeps the hovered or focused choice stable and selects the exact visible preset', () => {
    const { props } = showHero()
    const tile = screen.getByRole('button', { name: new RegExp(firstPrompt) })
    fireEvent.mouseEnter(tile)
    advance(24_000)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    act(() => tile.focus())
    fireEvent.mouseLeave(tile)
    advance(24_000)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    fireEvent.click(tile)
    expect(props.onChange).toHaveBeenLastCalledWith(firstPrompt, 'search.queryMexico')
    act(() => tile.blur())
    advance()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(nextPrompt) }))
    expect(props.onChange).toHaveBeenLastCalledWith(nextPrompt, 'search.queryGermanyAutomation')
  })

  it('supports explicit pause, manual next, and resume', () => {
    showHero()
    fireEvent.click(screen.getByRole('button', { name: '暂停示例轮换' }))
    advance(36_000)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '下一组示例' }))
    expect(screen.getByText(nextPrompt)).toBeTruthy()
    advance(24_000)
    expect(screen.getByText(nextPrompt)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '开始示例轮换' }))
    advance()
    expect(screen.getByText(firstPrompt)).toBeTruthy()
  })

  it('restarts the reading interval when returning from a hidden tab', () => {
    let visibility: DocumentVisibilityState = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    showHero()
    advance(6_000)
    visibility = 'hidden'
    fireEvent(document, new Event('visibilitychange'))
    advance(24_000)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    visibility = 'visible'
    fireEvent(document, new Event('visibilitychange'))
    advance(11_999)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    advance(1)
    expect(screen.getByText(nextPrompt)).toBeTruthy()
  })

  it('stops automatic changes when busy or compact', () => {
    const { props, rerender } = showHero()
    rerender(<SearchHero {...props} disabled />)
    advance(24_000)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    expect(screen.getByRole('button', { name: '下一组示例' })).toHaveProperty('disabled', true)
    rerender(<SearchHero {...props} compact />)
    advance(24_000)
    expect(screen.queryByText(firstPrompt)).toBeNull()
    rerender(<SearchHero {...props} />)
    advance()
    expect(screen.getByText(nextPrompt)).toBeTruthy()
  })

  it('starts paused for reduced-motion preferences and still allows manual browsing', () => {
    reduceMotion = true
    showHero()
    advance(36_000)
    expect(screen.queryByText(nextPrompt)).toBeNull()
    expect(screen.getByRole('button', { name: '开始示例轮换' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '下一组示例' }))
    expect(screen.getByText(nextPrompt)).toBeTruthy()
  })
})
