// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'

import type {
  ContentAssetJob,
  ContentAssetWorkflowPort,
  ContentAssetWorkflowProgress,
} from '@/lib/content-assets/client'
import { ContentAssetWorkflowDialog } from './ContentAssetWorkflowDialog'

const jobId = '22222222-2222-4222-8222-222222222222'
const now = '2026-08-24T10:00:00.000Z'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('ContentAssetWorkflowDialog', () => {
  it('uploads 1–8 images, shows canonical job progress, then previews and downloads generated outputs', async () => {
    const port = new WorkflowFake([
      job('RUNNING', { progress: 52, statusMessage: '正在生成产品图' }),
      completedJob(),
    ])
    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={5} />)
    const user = userEvent.setup()

    await user.upload(screen.getByLabelText('上传产品图片'), [
      new File(['image-a'], 'front.png', { type: 'image/png' }),
      new File(['image-b'], 'side.webp', { type: 'image/webp' }),
    ])
    expect(screen.getByText('front.png')).toBeTruthy()
    expect(screen.getByText('side.webp')).toBeTruthy()
    expect(screen.getByText('已选 2 / 8 张')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '开始生成' }))

    expect(await screen.findByText('正在上传 2 / 2')).toBeTruthy()
    expect(localStorage.getItem('aivoya.content-asset.active-job')).toBe(jobId)
    expect(await screen.findByText('正在生成产品图')).toBeTruthy()
    expect(await screen.findByText('内容资产已生成')).toBeTruthy()

    expect(screen.getByRole('img', { name: 'hero.png' }).getAttribute('src')).toBe(
      'https://api.test/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000001/content',
    )
    expect(screen.getByTitle('中文 HTML 预览').getAttribute('src')).toBe(
      'https://api.test/api/v1/content-assets/artifacts/70000000-0000-4000-8000-000000000002/content',
    )
    expect(screen.getByRole('link', { name: '下载中文 PDF' }).getAttribute('download')).toBe('brochure-zh-CN.pdf')
    expect(screen.getByRole('link', { name: '下载英文 PDF' }).getAttribute('download')).toBe('brochure-en-US.pdf')
  })

  it('restores the active job after refresh without uploading or creating another job', async () => {
    localStorage.setItem('aivoya.content-asset.active-job', jobId)
    const port = new WorkflowFake([job('RUNNING', {
      progress: 70,
      statusMessage: '正在输出中英文 PDF',
    })])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} />)
    const user = userEvent.setup()

    expect(await screen.findByText('已恢复上次任务')).toBeTruthy()
    expect(screen.getByText('正在输出中英文 PDF')).toBeTruthy()
    expect(port.startCalls).toBe(0)
    expect(port.getCalls).toBe(1)
    await user.click(screen.getByRole('button', { name: '刷新状态' }))
    await waitFor(() => expect(port.getCalls).toBe(2))
  })

  it('shows an explicit terminal failure and reports incomplete PDF output', async () => {
    const failedPort = new WorkflowFake([job('DEAD', {
      errorCode: 'CONTENT_ASSET_RENDER_FAILED',
      statusMessage: 'PDF 渲染失败，请重试',
    })])
    localStorage.setItem('aivoya.content-asset.active-job', jobId)
    const { unmount } = render(
      <ContentAssetWorkflowDialog open onOpenChange={() => {}} port={failedPort} pollIntervalMs={5} />,
    )
    expect(await screen.findByText('PDF 渲染失败，请重试')).toBeTruthy()
    await new Promise((resolve) => window.setTimeout(resolve, 20))
    expect(failedPort.getCalls).toBe(1)
    unmount()

    localStorage.setItem('aivoya.content-asset.active-job', jobId)
    const incomplete = completedJob().artifacts.filter(({ locale }) => locale !== 'en-US')
    render(<ContentAssetWorkflowDialog
      open
      onOpenChange={() => {}}
      port={new WorkflowFake([{ ...completedJob(), artifacts: incomplete }])}
      pollIntervalMs={60_000}
    />)
    expect(await screen.findByText('输出不完整：缺少英文 PDF')).toBeTruthy()
    expect(screen.queryByRole('link', { name: '下载英文 PDF' })).toBeNull()
  })

  it('recovers a persisted submission intent when the Job response was lost', async () => {
    const port = new WorkflowFake([], job('ACCEPTED'))

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={60_000} />)

    expect(await screen.findByText('已恢复上次任务')).toBeTruthy()
    expect(screen.getByText('任务已接收')).toBeTruthy()
    expect(port.resumeCalls).toBe(1)
    expect(port.startCalls).toBe(0)
  })

  it('continues polling after one transient GET failure and stops at the terminal state', async () => {
    localStorage.setItem('aivoya.content-asset.active-job', jobId)
    const port = new WorkflowFake([
      job('RUNNING', { progress: 40, statusMessage: '正在生成产品图' }),
      new Error('网络暂时中断'),
      completedJob(),
    ])

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={5} />)

    expect(await screen.findByText('正在生成产品图')).toBeTruthy()
    expect(await screen.findByText('内容资产已生成')).toBeTruthy()
    expect(port.getCalls).toBe(3)
    await new Promise((resolve) => window.setTimeout(resolve, 20))
    expect(port.getCalls).toBe(3)
  })

  it('clears a pending submission only after the user explicitly abandons it', async () => {
    const port = new WorkflowFake([], new Error('暂时无法恢复提交'))
    const user = userEvent.setup()

    render(<ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} />)

    expect(await screen.findByText('暂时无法恢复提交')).toBeTruthy()
    expect(port.clearCalls).toBe(0)
    await user.click(screen.getByRole('button', { name: '放弃旧尝试' }))
    expect(port.clearCalls).toBe(1)
  })

  it('aborts an in-flight poll when the dialog unmounts', async () => {
    const port = new HangingWorkflowFake(job('RUNNING'))
    const { unmount } = render(
      <ContentAssetWorkflowDialog open onOpenChange={() => {}} port={port} pollIntervalMs={5} />,
    )

    expect(await screen.findByText('已恢复上次任务')).toBeTruthy()
    await waitFor(() => expect(port.getCalls).toBe(1))
    unmount()
    expect(port.lastSignal?.aborted).toBe(true)
  })
})

class WorkflowFake implements ContentAssetWorkflowPort {
  startCalls = 0
  getCalls = 0
  resumeCalls = 0
  clearCalls = 0
  private readonly statuses: Array<ContentAssetJob | Error>
  private readonly pending: ContentAssetJob | Error | null

  constructor(statuses: Array<ContentAssetJob | Error>, pending: ContentAssetJob | Error | null = null) {
    this.statuses = statuses
    this.pending = pending
  }

  async start(
    _files: readonly File[],
    _idempotencyKey: string,
    options?: Readonly<{ onProgress?: (progress: ContentAssetWorkflowProgress) => void }>,
  ): Promise<ContentAssetJob> {
    this.startCalls += 1
    options?.onProgress?.({ stage: 'UPLOADING', completedFiles: 0, totalFiles: 2 })
    options?.onProgress?.({ stage: 'UPLOADING', completedFiles: 2, totalFiles: 2 })
    options?.onProgress?.({ stage: 'CREATING_JOB', completedFiles: 2, totalFiles: 2 })
    return job('ACCEPTED')
  }

  async getJob(): Promise<ContentAssetJob> {
    const value = this.statuses[Math.min(this.getCalls, this.statuses.length - 1)]!
    this.getCalls += 1
    if (value instanceof Error) throw value
    return value
  }

  async resumePending(): Promise<ContentAssetJob | null> {
    this.resumeCalls += 1
    if (this.pending instanceof Error) throw this.pending
    return this.pending
  }

  clearPendingIntent(): void {
    this.clearCalls += 1
  }

  hasPendingIntent(): boolean {
    return this.pending !== null
  }

  artifactContentUrl(artifactId: string): string {
    return `https://api.test/api/v1/content-assets/artifacts/${encodeURIComponent(artifactId)}/content`
  }
}

class HangingWorkflowFake implements ContentAssetWorkflowPort {
  getCalls = 0
  lastSignal: AbortSignal | undefined
  private readonly pending: ContentAssetJob

  constructor(pending: ContentAssetJob) {
    this.pending = pending
  }

  async start(): Promise<ContentAssetJob> {
    throw new Error('start is not expected')
  }

  async resumePending(): Promise<ContentAssetJob> {
    return this.pending
  }

  hasPendingIntent(): boolean {
    return true
  }

  clearPendingIntent(): void {}

  async getJob(_jobId: string, signal?: AbortSignal): Promise<ContentAssetJob> {
    this.getCalls += 1
    this.lastSignal = signal
    return new Promise(() => {})
  }

  artifactContentUrl(artifactId: string): string {
    return artifactId
  }
}

function job(
  status: ContentAssetJob['status'],
  overrides: Partial<ContentAssetJob> = {},
): ContentAssetJob {
  return {
    jobId,
    status,
    progress: 0,
    statusMessage: '任务已接收',
    errorCode: null,
    checkpoints: [],
    artifacts: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function completedJob(): ContentAssetJob {
  return job('SUCCEEDED', {
    progress: 100,
    statusMessage: '内容资产已生成',
    artifacts: [
      artifact('70000000-0000-4000-8000-000000000001', 'GENERATED_IMAGE', null, 'hero.png', 'image/png'),
      artifact('70000000-0000-4000-8000-000000000002', 'HTML', 'zh-CN', 'brochure-zh-CN.html', 'text/html; charset=utf-8'),
      artifact('70000000-0000-4000-8000-000000000003', 'HTML', 'en-US', 'brochure-en-US.html', 'text/html; charset=utf-8'),
      artifact('70000000-0000-4000-8000-000000000004', 'PDF', 'zh-CN', 'brochure-zh-CN.pdf', 'application/pdf'),
      artifact('70000000-0000-4000-8000-000000000005', 'PDF', 'en-US', 'brochure-en-US.pdf', 'application/pdf'),
    ],
  })
}

function artifact(
  artifactId: string,
  kind: 'GENERATED_IMAGE' | 'HTML' | 'PDF',
  locale: 'zh-CN' | 'en-US' | null,
  filename: string,
  mimeType: 'image/png' | 'text/html; charset=utf-8' | 'application/pdf',
) {
  return {
    artifactId,
    kind,
    locale,
    filename,
    mimeType,
    byteSize: '7',
    contentPath: `/api/v1/content-assets/artifacts/${artifactId}/content`,
  } as const
}
