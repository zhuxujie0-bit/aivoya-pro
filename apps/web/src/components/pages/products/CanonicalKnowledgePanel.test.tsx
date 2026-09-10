// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProductFileView } from '@aivoya/contracts/products'
import { CanonicalKnowledgePanel } from './CanonicalKnowledgePanel'

const now = '2026-09-01T08:00:00.000Z'
const productFile: ProductFileView = {
  id: '22222222-2222-4222-8222-222222222222',
  productId: '11111111-1111-4111-8111-111111111111',
  originalName: '灭蚊灯-产品手册.pdf',
  mimeType: 'application/pdf',
  size: '10',
  sha256: 'a'.repeat(64),
  kind: 'DOCUMENT',
  status: 'PARSED',
  createdAt: now,
}

const entries = [{
  id: '44444444-4444-4444-8444-444444444444',
  productId: productFile.productId,
  dimension: 'ADVANTAGES' as const,
  status: 'ACTIVE' as const,
  version: 1,
  currentVersion: {
    id: '55555555-5555-4555-8555-555555555555',
    versionNumber: 1,
    title: '额定功率',
    body: '风扇额定功率为 9W。',
    confidence: 94,
    origin: 'AI_EXTRACTED' as const,
    actorId: '66666666-6666-4666-8666-666666666666',
    evidenceCount: 1,
    restoredFromVersionId: null,
    createdAt: now,
    evidence: [{
      id: '77777777-7777-4777-8777-777777777777',
      productFileId: productFile.id,
      locator: { type: 'PAGE' as const, pageNumber: 2 },
      excerpt: '风扇额定功率：9W',
      confidence: 92,
    }],
  },
  createdAt: now,
  updatedAt: now,
}]

describe('CanonicalKnowledgePanel', () => {
  afterEach(cleanup)

  it('renders the real dimension, knowledge content, confidence, and file-backed evidence', () => {
    render(<CanonicalKnowledgePanel entries={entries} files={[productFile]} />)

    expect(screen.getAllByText('能力优势').length).toBeGreaterThanOrEqual(1)
    // 事实证据不再作为并列的第七维出现：它是评价的原料，归产品简介呈现，
    // 摆在六维旁边会让读者以为雷达图少画了一根轴。
    expect(screen.queryByText('事实证据')).toBeNull()
    expect(screen.getByText('额定功率')).toBeTruthy()
    expect(screen.getByText('风扇额定功率为 9W。')).toBeTruthy()
    expect(screen.getByText('94%')).toBeTruthy()
    expect(screen.getByText('灭蚊灯-产品手册.pdf')).toBeTruthy()
    expect(screen.getByText('风扇额定功率：9W')).toBeTruthy()
    expect(screen.getByText('第 2 页')).toBeTruthy()
    expect(screen.queryByText(/雷达|完成度/)).toBeNull()
  })

  it('shows an honest empty state when canonical knowledge has not been committed', () => {
    render(<CanonicalKnowledgePanel entries={[]} files={[productFile]} />)

    expect(screen.getByText('暂无已持久化知识')).toBeTruthy()
    expect(screen.getByText('解析任务完成后，真实 Knowledge 会显示在这里。')).toBeTruthy()
  })

  it('makes loading and read failures explicit without falling back to demo data', () => {
    render(<CanonicalKnowledgePanel entries={[]} files={[]} loading error="已解析产品知识暂时无法读取，请稍后重试。" onRetry={() => {}} />)

    expect(screen.getByText('正在读取已持久化知识…')).toBeTruthy()
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
    expect(screen.queryByText('暂无已持久化知识')).toBeNull()
  })

  it('六个维度顺序铺开，不再把右侧关进独立滚动区', () => {
    // 每个维度只有一两条知识，独立滚动区根本撑不出滚动条，却又拦下了滚轮——
    // 结果是鼠标停在上面整页也滚不动。改成跟着页面滚，目录负责定位。
    const { container } = render(<CanonicalKnowledgePanel entries={entries} files={[productFile]} />)

    const sections = container.querySelectorAll('[data-dimension]')
    expect(sections).toHaveLength(6)
    expect([...sections].map((s) => s.getAttribute('data-dimension'))).toEqual([
      'advantages', 'benefits', 'roles', 'scenarios', 'limits', 'credibility',
    ])
    expect(container.querySelector('[data-lenis-prevent]')).toBeNull()
    expect(container.querySelector('.overflow-y-auto')).toBeNull()
  })

  it('没有知识的维度也留一块，明说这一维暂时没有内容', () => {
    render(<CanonicalKnowledgePanel entries={entries} files={[productFile]} />)

    // 只有 ADVANTAGES 有条目，其余五维各留一块空态——缺口比隐藏更诚实。
    expect(screen.getAllByText('该维度暂无已持久化知识。').length).toBe(5)
  })
})
