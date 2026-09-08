// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router'

import { RelatedJobsPanel } from './RelatedJobsPanel'

afterEach(() => cleanup())

const JOB = {
  id: '11111111-1111-4111-8111-111111111111',
  type: 'product.parse.v1',
  status: 'DEAD' as const,
  progress: 62,
  errorCode: 'PROVIDER_UNAVAILABLE',
  createdAt: '2026-09-08T10:00:00.000Z',
  updatedAt: '2026-09-08T10:01:00.000Z',
  productId: '22222222-2222-4222-8222-222222222222',
  productFileId: '33333333-3333-4333-8333-333333333333',
  assetId: null,
}

describe('RelatedJobsPanel', () => {
  it('shows a real job status, safe failure code, and known product link', () => {
    render(<MemoryRouter><RelatedJobsPanel jobs={[JOB]} loading={false} error={false} stale={false} /></MemoryRouter>)

    expect(screen.getByText('产品资料解析')).toBeTruthy()
    expect(screen.getByText('失败')).toBeTruthy()
    expect(screen.getByText('失败码: PROVIDER_UNAVAILABLE')).toBeTruthy()
    expect(screen.getByRole('link', { name: '打开产品' }).getAttribute('href')).toBe(`/products/${JOB.productId}`)
  })

  it('reports a failed poll without inventing an empty task result', () => {
    render(<RelatedJobsPanel jobs={[]} loading={false} error stale={false} />)
    expect(screen.getByText('任务列表加载失败，请稍后重试')).toBeTruthy()
  })
})
