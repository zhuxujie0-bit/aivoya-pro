// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ProductEvidencePanel } from './ProductEvidencePanel'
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
    qualityFlags: ['SOURCE_TEXT_NORMALIZED'],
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
  it.each([
    ['COMPLETE', '资料证据完整'],
    ['PARTIAL', '资料证据部分完整'],
    ['NEEDS_REVIEW', '需要人工复核'],
    ['NEEDS_OCR', '需要 OCR 提取'],
    ['NEEDS_VISION', '需要视觉提取'],
    ['UNUSABLE', '资料不可用'],
  ] as const)('renders Chinese business outcome %s', (outcome, label) => {
    render(<ProductEvidencePanel evidence={evidence(outcome)} />)

    expect(screen.getByText(label)).toBeTruthy()
  })

  it('renders hard evidence type, original text, machine observation, and source locators', () => {
    render(<ProductEvidencePanel evidence={evidence('PARTIAL')} />)

    expect(screen.getAllByText('硬证据')).toHaveLength(3)
    expect(screen.getAllByText('原文')).toHaveLength(2)
    expect(screen.getByText('月产能 800 万件')).toBeTruthy()
    expect(screen.getByText('机器观察')).toBeTruthy()
    expect(screen.getByText('图中识别到 IATF16949 标识')).toBeTruthy()
    expect(screen.getAllByText(/产品参数手册\.pdf/)).toHaveLength(3)
    expect(screen.getByText(/第 12 页/)).toBeTruthy()
    expect(screen.getAllByText(/参数表/)).toHaveLength(2)
    expect(screen.getAllByText(/B4:D4/)).toHaveLength(2)
    expect(screen.getByText('SOURCE_TEXT_NORMALIZED')).toBeTruthy()
    expect(screen.getByText('TABLE_HEADER_INFERRED')).toBeTruthy()
  })

  it('makes OCR and vision provenance explicit as machine extracted and not human verified', () => {
    const model: ProductEvidenceViewModel = {
      ...evidence('NEEDS_VISION'),
      blocks: [
      {
        id: 'block-vision-1',
        evidenceType: 'VISION',
        machineObservation: { state: 'KNOWN', text: '检测到产品剖面图' },
        source: { fileName: '产品剖面图.jpg', pageNumber: 2 },
        qualityFlags: ['VISION_MACHINE_EXTRACTED'],
      },
      ],
    }

    render(<ProductEvidencePanel evidence={model} />)

    expect(screen.getByText('机器提取')).toBeTruthy()
    expect(screen.getByText('未经人工核验')).toBeTruthy()
    expect(screen.getByText('VISION_MACHINE_EXTRACTED')).toBeTruthy()
    expect(screen.queryByText(/\d+%/)).toBeNull()
  })

  it('distinguishes unknown observations from extraction failures', () => {
    const model: ProductEvidenceViewModel = {
      ...evidence('NEEDS_REVIEW'),
      blocks: [
      {
        id: 'unknown-1',
        evidenceType: 'TEXT',
        originalText: { state: 'UNKNOWN' },
        source: { fileName: 'empty.txt' },
        qualityFlags: ['NO_TEXT_FOUND'],
      },
      {
        id: 'failed-1',
        evidenceType: 'OCR',
        machineObservation: { state: 'FAILED', text: 'OCR 服务未完成提取' },
        source: { fileName: 'scan.png', pageNumber: 1 },
        qualityFlags: ['OCR_FAILED'],
      },
      ],
    }

    render(<ProductEvidencePanel evidence={model} />)

    expect(screen.getAllByText('未知（未提取到可判断内容）')).toHaveLength(2)
    expect(screen.getByText('提取失败')).toBeTruthy()
    expect(screen.getByText('OCR 服务未完成提取')).toBeTruthy()
    expect(screen.getByText('NO_TEXT_FOUND')).toBeTruthy()
    expect(screen.getByText('OCR_FAILED')).toBeTruthy()
  })
})
