// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'

import { ProductEvidencePanel } from './ProductEvidencePanel'
import { productEvidenceFromJob } from './product-evidence'
import type { ProductEvidenceViewModel } from './product-evidence'

afterEach(cleanup)

const source = {
  fileName: '产品参数手册.pdf',
  pageNumber: 12,
  sheetName: '参数表',
  cellRange: 'B4:D4',
}

function evidence(outcome: ProductEvidenceViewModel['outcome']): ProductEvidenceViewModel {
  return {
    outcome,
    fileName: source.fileName,
    unreadableItems: [],
    blocks: [
      {
        id: 'block-text-1',
        evidenceType: 'TEXT',
        originalText: '月产能 800 万件',
        source,
        qualityFlags: [],
      },
      {
        id: 'block-table-1',
        evidenceType: 'TABLE',
        originalText: '交付周期\t15 天',
        source: { ...source, pageNumber: undefined },
        qualityFlags: ['TABLE_HEADER_INFERRED'],
      },
      {
        id: 'block-ocr-1',
        evidenceType: 'OCR',
        machineObservation: { state: 'KNOWN', text: '图中识别到 IATF16949 标识' },
        source: { fileName: '证书扫描件.png', pageNumber: 1 },
        qualityFlags: ['OCR_MACHINE_EXTRACTED'],
      },
    ],
  }
}

describe('ProductEvidencePanel', () => {
  it('maps a canonical V2 job result into evidence blocks without confidence percentages', () => {
    const model = productEvidenceFromJob({
      id: '11111111-1111-4111-8111-111111111111',
      type: 'product.prepare-evidence.v2',
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: '2026-09-02T08:00:00.000Z',
      updatedAt: '2026-09-02T08:00:00.000Z',
      result: {
        productId: '22222222-2222-4222-8222-222222222222',
        productFileId: '33333333-3333-4333-8333-333333333333',
        sourceFileSha256: 'a'.repeat(64),
        businessOutcome: 'COMPLETE',
        profiles: ['METADATA', 'TABLE', 'TEXT'],
        blockCount: 2,
        schemaVersion: 'product-hard-evidence/1',
        tenantId: '44444444-4444-4444-8444-444444444444',
        parseJobId: '55555555-5555-4555-8555-555555555555',
        profileVersions: { TEXT: 'native-extractor/1' },
        blocks: [
          {
            sourceBlockId: 'source-block:text',
            category: 'EXTRACTED_TEXT',
            sourceFileSha256: 'a'.repeat(64),
            profile: 'TEXT',
            profileVersion: 'native-extractor/1',
            locator: { type: 'PAGE', pageNumber: 3 },
            method: 'native-extractor',
            quality: 'EXACT',
            text: '交付周期 15 天',
          },
          {
            sourceBlockId: 'source-block:table',
            category: 'EXTRACTED_TABLE',
            sourceFileSha256: 'a'.repeat(64),
            profile: 'TABLE',
            profileVersion: 'native-extractor/1',
            locator: { type: 'CELL', sheetName: '参数表', cell: 'B4' },
            method: 'native-extractor',
            quality: 'PARTIAL',
            text: '15 天',
          },
        ],
        fingerprint: 'b'.repeat(64),
      },
    }, '手册.pdf')

    expect(model).toMatchObject({ outcome: 'COMPLETE', fileName: '手册.pdf' })
    expect(model.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'source-block:text', evidenceType: 'TEXT', originalText: '交付周期 15 天' }),
      expect.objectContaining({ id: 'source-block:table', evidenceType: 'TABLE', originalText: '15 天', qualityFlags: ['PARTIAL_EXTRACTION'] }),
    ]))
    expect(JSON.stringify(model)).not.toMatch(/confidence|\d+%/iu)
  })

  it('drops locator-only vision fields and the model self-reported unknowns', () => {
    const model = productEvidenceFromJob({
      type: 'product.prepare-evidence.v2',
      result: {
        businessOutcome: 'COMPLETE',
        blocks: [
          {
            sourceBlockId: 'vision:observation', category: 'MACHINE_VISUAL_OBSERVATION', quality: 'EXACT',
            locator: { type: 'PAGE', pageNumber: 1 },
            method: 'vision:dashscope/qwen;durationMs=100;assetSha256=' + 'c'.repeat(64) + ';field=visualObservations',
            text: '可见黑色主体与两个圆形风扇。',
          },
          {
            sourceBlockId: 'vision:layout', category: 'MACHINE_VISUAL_OBSERVATION', quality: 'EXACT',
            locator: { type: 'PAGE', pageNumber: 1 },
            method: 'vision:dashscope/qwen;durationMs=100;field=layoutRelations',
            text: '标题位于图像左上方。',
          },
          {
            sourceBlockId: 'vision:anchor', category: 'MACHINE_VISUAL_OBSERVATION', quality: 'EXACT',
            locator: { type: 'PAGE', pageNumber: 1 },
            method: 'vision:dashscope/qwen;durationMs=100;field=visualAnchors',
            text: 'anchor: top-left',
          },
          {
            sourceBlockId: 'vision:unknown', category: 'MACHINE_VISUAL_OBSERVATION', quality: 'PARTIAL',
            locator: { type: 'PAGE', pageNumber: 1 },
            method: 'vision:dashscope/qwen;durationMs=100;field=unknowns',
            text: '无法判断材质。',
          },
        ],
      },
    }, '样本.docx')

    expect(model.blocks.map((block) => block.id)).toEqual(['vision:observation'])
  })

  it.each([
    ['COMPLETE', '已读取完整'],
    ['PARTIAL', '已读取主要内容'],
    ['NEEDS_REVIEW', '已读取主要内容'],
    ['NEEDS_OCR', '正在读取图片中的文字'],
    ['NEEDS_VISION', '正在读取图片内容'],
    ['UNUSABLE', '未读到内容'],
  ] as const)('renders Chinese business outcome %s without internal codes', (outcome, label) => {
    render(<ProductEvidencePanel evidence={evidence(outcome)} />)

    expect(screen.getByText(label)).toBeTruthy()
  })

  it('orders mixed evidence by source page and summarizes visible evidence types', () => {
    const model: ProductEvidenceViewModel = {
      outcome: 'COMPLETE',
      fileName: '混合资料.pdf',
      unreadableItems: [],
      blocks: [
        {
          id: 'text-page-3',
          evidenceType: 'TEXT',
          originalText: '第 3 页文本',
          source: { fileName: '混合资料.pdf', pageNumber: 3 },
          qualityFlags: [],
        },
        {
          id: 'vision-page-1',
          evidenceType: 'VISION',
          machineObservation: { state: 'KNOWN', text: '第 1 页图片内容' },
          source: { fileName: '混合资料.pdf', pageNumber: 1 },
          qualityFlags: [],
        },
        {
          id: 'ocr-page-2',
          evidenceType: 'OCR',
          machineObservation: { state: 'KNOWN', text: '第 2 页图片文字' },
          source: { fileName: '混合资料.pdf', pageNumber: 2 },
          qualityFlags: [],
        },
      ],
    }

    render(<ProductEvidencePanel evidence={model} />)

    const items = [...document.querySelectorAll<HTMLLIElement>('[data-evidence-item]')]
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('第 1 页图片内容'),
      expect.stringContaining('第 2 页图片文字'),
      expect.stringContaining('第 3 页文本'),
    ])
    expect(screen.getByText('来源文件：混合资料.pdf · 共 3 条内容 · 文本 1 · 图片文字 1 · 图片内容 1')).toBeTruthy()
  })

  it('never surfaces review prompts, internal codes, provider names or Office media paths', async () => {
    const model: ProductEvidenceViewModel = {
      ...evidence('NEEDS_REVIEW'),
      blocks: [
        {
          id: 'vision-1',
          evidenceType: 'VISION',
          machineObservation: { state: 'KNOWN', text: '可见黑色主体与两个圆形风扇。' },
          source: { fileName: '长文档.docx', archiveEntry: 'word/media/image2.png' },
          qualityFlags: ['PARTIAL_EXTRACTION', 'VISION_MACHINE_EXTRACTED'],
        },
        {
          id: 'vision-2',
          evidenceType: 'VISION',
          machineObservation: { state: 'KNOWN', text: '可见白色背景。' },
          source: { fileName: '长文档.docx', archiveEntry: 'word/media/image3.png' },
          qualityFlags: [],
        },
        {
          id: 'vision-3',
          evidenceType: 'VISION',
          machineObservation: { state: 'KNOWN', text: '可见产品侧面。' },
          source: { fileName: '长文档.docx', archiveEntry: 'word/media/image4.png' },
          qualityFlags: [],
        },
      ],
    }

    const { container } = render(<ProductEvidencePanel evidence={model} />)

    expect(container.textContent).not.toMatch(/人工|复核|核验|PARTIAL_EXTRACTION|NEEDS_REVIEW|VISION_MACHINE_EXTRACTED|imgLayer|a14|wdp|locator|word\/media/u)
    expect(screen.getAllByText('图片内容')).toHaveLength(3)
    expect(screen.getByText('内容可能不完整')).toBeTruthy()

    expect(screen.getByText('可见产品侧面。')).toBeTruthy()
  })

  it('shows unreadable items when the backend lists them, and nothing at all when it does not', () => {
    const withItems: ProductEvidenceViewModel = {
      ...evidence('PARTIAL'),
      unreadableItems: [{ name: '附件-旧版.doc', reason: '格式不支持' }],
    }
    const { container, rerender } = render(<ProductEvidencePanel evidence={withItems} />)
    expect(screen.getByText(/附件-旧版\.doc/)).toBeTruthy()

    rerender(<ProductEvidencePanel evidence={evidence('PARTIAL')} />)
    expect(container.textContent).not.toMatch(/未能读取|未解析|失败/u)
  })

  it('fills the overview by bucket water level and shows all items after expanding', async () => {
    const model: ProductEvidenceViewModel = {
      outcome: 'COMPLETE',
      fileName: '长文档.docx',
      unreadableItems: [],
      blocks: [
        ...Array.from({ length: 4 }, (_, index) => ({
          id: `text-${index}`,
          evidenceType: 'TEXT' as const,
          originalText: `文本第 ${index + 1} 条`,
          source: { fileName: '长文档.docx', pageNumber: index + 1 },
          qualityFlags: [],
        })),
        ...Array.from({ length: 4 }, (_, index) => ({
          id: `table-${index}`,
          evidenceType: 'TABLE' as const,
          originalText: `表格第 ${index + 1} 条`,
          source: { fileName: '长文档.docx', pageNumber: index + 5 },
          qualityFlags: [],
        })),
        ...Array.from({ length: 4 }, (_, index) => ({
          id: `vision-${index}`,
          evidenceType: 'VISION' as const,
          machineObservation: { state: 'KNOWN' as const, text: `图片第 ${index + 1} 条` },
          source: { fileName: '长文档.docx', pageNumber: index + 9 },
          qualityFlags: [],
        })),
      ],
    }

    render(<ProductEvidencePanel evidence={model} />)

    const overviewItems = [...document.querySelectorAll<HTMLLIElement>('[data-evidence-item]')]
    expect(overviewItems).toHaveLength(9)
    expect(screen.getByText('文本第 1 条')).toBeTruthy()
    expect(screen.getByText('文本第 2 条')).toBeTruthy()
    expect(screen.getByText('文本第 3 条')).toBeTruthy()
    expect(screen.queryByText('文本第 4 条')).toBeNull()
    expect(screen.getByText('表格第 1 条')).toBeTruthy()
    expect(screen.getByText('表格第 2 条')).toBeTruthy()
    expect(screen.getByText('表格第 3 条')).toBeTruthy()
    expect(screen.queryByText('表格第 4 条')).toBeNull()
    expect(screen.getByText('图片第 1 条')).toBeTruthy()
    expect(screen.getByText('图片第 2 条')).toBeTruthy()
    expect(screen.getByText('图片第 3 条')).toBeTruthy()
    expect(screen.queryByText('图片第 4 条')).toBeNull()
    expect(screen.getByRole('button', { name: '查看全部 12 条' })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: '查看全部 12 条' }))
    expect(document.querySelectorAll('[data-evidence-item]')).toHaveLength(12)
    expect(screen.getByText('文本第 4 条')).toBeTruthy()
    expect(screen.getByText('表格第 4 条')).toBeTruthy()
    expect(screen.getByText('图片第 4 条')).toBeTruthy()
    expect(screen.getByRole('button', { name: '收起' })).toBeTruthy()
  })

  it('renders a derived visual asset when the job method carries an asset SHA, and no empty image otherwise', () => {
    const assetSha256 = 'c'.repeat(64)
    const model = productEvidenceFromJob({
      type: 'product.prepare-evidence.v2',
      result: {
        businessOutcome: 'COMPLETE',
        blocks: [{
          sourceBlockId: 'asset-block', category: 'ASSET_REFERENCE', text: '图片资产', quality: 'EXACT',
          locator: { type: 'PAGE', pageNumber: 2 }, method: `derived-asset;assetSha256=${assetSha256}`,
        }],
      },
    }, '样本.pdf', { productId: '11111111-1111-4111-8111-111111111111', jobId: '22222222-2222-4222-8222-222222222222' })

    expect(model.blocks[0]?.previewUrl).toBe(
      `/api/v1/products/11111111-1111-4111-8111-111111111111/parse-jobs/22222222-2222-4222-8222-222222222222/evidence-assets/${assetSha256}/content`,
    )
    render(<ProductEvidencePanel evidence={model} />)
    expect(screen.getByRole('img', { name: /样本.pdf/ }).getAttribute('src')).toBe(model.blocks[0]!.previewUrl)

    const withoutPreview: ProductEvidenceViewModel = {
      ...model,
      blocks: [{ ...model.blocks[0]!, previewUrl: undefined }],
    }
    cleanup()
    render(<ProductEvidencePanel evidence={withoutPreview} />)
    expect(screen.queryByRole('img')).toBeNull()
  })
})

describe('image group cards', () => {
  const assetKey = 'd'.repeat(64)
  const grouped: ProductEvidenceViewModel = {
    outcome: 'COMPLETE',
    fileName: '手册.docx',
    unreadableItems: [],
    blocks: [
      {
        id: 'meta-1', evidenceType: 'METADATA', originalText: '图片资产',
        source: { fileName: '手册.docx', pageNumber: 2 }, qualityFlags: [],
        previewUrl: '/api/v1/products/p/parse-jobs/j/evidence-assets/x/content', assetKey,
      },
      {
        id: 'ocr-1', evidenceType: 'OCR', machineObservation: { state: 'KNOWN', text: 'CORSAIR' },
        source: { fileName: '手册.docx', pageNumber: 2 }, qualityFlags: [], assetKey,
      },
      {
        id: 'vision-1', evidenceType: 'VISION', machineObservation: { state: 'KNOWN', text: '品牌标志' },
        source: { fileName: '手册.docx', pageNumber: 2 }, qualityFlags: [], assetKey,
      },
      {
        id: 'text-1', evidenceType: 'TEXT', originalText: '产品需求文件',
        source: { fileName: '手册.docx', pageNumber: 1 }, qualityFlags: [],
      },
    ],
  }

  it('merges same-asset blocks into one card with the image above its reading', () => {
    render(<ProductEvidencePanel evidence={grouped} />)

    const items = document.querySelectorAll('[data-evidence-item]')
    expect(items).toHaveLength(2)
    expect(screen.getByText(/图中文字：CORSAIR/)).toBeTruthy()
    expect(screen.getByText('品牌标志')).toBeTruthy()
    expect(screen.getByRole('img').getAttribute('src')).toContain('/evidence-assets/')
    expect(screen.getByText('产品需求文件')).toBeTruthy()
  })

  it('expands back to the full per-block list', async () => {
    render(<ProductEvidencePanel evidence={grouped} />)

    await userEvent.click(screen.getByRole('button', { name: '查看全部 4 条' }))
    expect(document.querySelectorAll('[data-evidence-item]')).toHaveLength(4)
    expect(screen.getByRole('button', { name: '收起' })).toBeTruthy()
  })
})
