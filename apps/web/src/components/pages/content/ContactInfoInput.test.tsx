// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'

import {
  CONTACT_INFO_HISTORY_KEY,
  CONTACT_INFO_HISTORY_LIMIT,
  ContactInfoInput,
  forgetContactInfo,
  rememberContactInfo,
} from './ContactInfoInput'

afterEach(cleanup)

beforeEach(() => {
  window.localStorage.clear()
})

function storedHistory(): string[] {
  return JSON.parse(window.localStorage.getItem(CONTACT_INFO_HISTORY_KEY) ?? '[]') as string[]
}

/** 受控宿主：模拟父组件持有 value */
function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial)
  return <ContactInfoInput value={value} onChange={setValue} />
}

describe('rememberContactInfo（localStorage 历史）', () => {
  it('写入历史，最新在前', () => {
    rememberContactInfo('13800000000')
    rememberContactInfo('wa.me/8613800000000')
    expect(storedHistory()).toEqual(['wa.me/8613800000000', '13800000000'])
  })

  it('trim 后为空则不写入', () => {
    rememberContactInfo('   ')
    expect(window.localStorage.getItem(CONTACT_INFO_HISTORY_KEY)).toBeNull()
  })

  it('重复值去重并提到最前', () => {
    rememberContactInfo('a@example.com')
    rememberContactInfo('13800000000')
    rememberContactInfo(' a@example.com ')
    expect(storedHistory()).toEqual(['a@example.com', '13800000000'])
  })

  it(`上限 ${CONTACT_INFO_HISTORY_LIMIT} 条，超出淘汰最旧`, () => {
    for (let i = 1; i <= CONTACT_INFO_HISTORY_LIMIT + 2; i += 1) {
      rememberContactInfo(`contact-${i}`)
    }
    const history = storedHistory()
    expect(history).toHaveLength(CONTACT_INFO_HISTORY_LIMIT)
    expect(history[0]).toBe(`contact-${CONTACT_INFO_HISTORY_LIMIT + 2}`)
    expect(history).not.toContain('contact-1')
    expect(history).not.toContain('contact-2')
  })

  it('forgetContactInfo 删除指定条', () => {
    rememberContactInfo('a@example.com')
    rememberContactInfo('13800000000')
    forgetContactInfo('a@example.com')
    expect(storedHistory()).toEqual(['13800000000'])
  })
})

describe('ContactInfoInput 组件', () => {
  it('textarea 受控：输入触发 onChange，外部 value 回填显示', () => {
    render(<Harness />)
    const textarea = screen.getByPlaceholderText(/联系方式（选填）/) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '13800000000' } })
    expect(textarea.value).toBe('13800000000')
    expect(textarea.rows).toBe(1)
  })

  it('历史 chip 展示，点击 chip 回填到 textarea', () => {
    rememberContactInfo('13800000000')
    rememberContactInfo('a@example.com')
    render(<Harness />)
    const chip = screen.getByTitle('13800000000')
    fireEvent.click(chip)
    const textarea = screen.getByPlaceholderText(/联系方式（选填）/) as HTMLTextAreaElement
    expect(textarea.value).toBe('13800000000')
  })

  it('chip 上的 × 删除该条记忆并刷新列表', () => {
    rememberContactInfo('13800000000')
    rememberContactInfo('a@example.com')
    render(<Harness />)
    fireEvent.click(screen.getByLabelText('删除历史：a@example.com'))
    expect(storedHistory()).toEqual(['13800000000'])
    expect(screen.queryByTitle('a@example.com')).toBeNull()
    expect(screen.getByTitle('13800000000')).toBeTruthy()
  })

  it('rememberContactInfo 后组件 chips 自动刷新', () => {
    render(<Harness />)
    expect(screen.queryByTitle('new@example.com')).toBeNull()
    act(() => rememberContactInfo('new@example.com'))
    expect(screen.getByTitle('new@example.com')).toBeTruthy()
  })
})
