// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent } from '@testing-library/react'
import { CandidateAvatar } from './CandidateAvatar.js'

afterEach(cleanup)

const CANDIDATE = '70000000-0000-4000-8000-000000000001'

describe('CandidateAvatar', () => {
  it('renders the local product image first', () => {
    const { container } = render(
      <CandidateAvatar candidateId={CANDIDATE} displayName="Flowtron" className="lp-co-fav" />,
    )
    const image = container.querySelector('img')
    // 图片走本地 media:// 协议，渲染进程绝不向 Google 发请求。
    expect(image?.getAttribute('src')).toBe(`media://thumbnail/${CANDIDATE}.jpg`)
  })

  it('falls back to the initial when the candidate has no product image', () => {
    // 关键词与地图搜索的候选本来就没有配图，那个地址会 404——
    // 「没有图」是常态而不是错误，不能留一张裂图在列表里。
    const { container } = render(
      <CandidateAvatar candidateId={CANDIDATE} displayName="Flowtron" className="lp-co-fav" fallbackColor="#2e7d4f" />,
    )
    fireEvent.error(container.querySelector('img')!)

    expect(screen.getByText('F')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(getComputedStyle(screen.getByText('F')).backgroundColor).toBe('rgb(46, 125, 79)')
  })

  it('uses a placeholder glyph for a blank name', () => {
    const { container } = render(
      <CandidateAvatar candidateId={CANDIDATE} displayName="   " className="live-avatar" />,
    )
    fireEvent.error(container.querySelector('img')!)

    expect(screen.getByText('·')).toBeTruthy()
  })
})
