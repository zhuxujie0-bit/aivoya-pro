// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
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
