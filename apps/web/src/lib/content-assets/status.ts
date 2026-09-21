/**
 * 内容资产相关的中文展示口径（唯一来源，避免各组件各写一套文案）。
 * 风格与 apps/web/src/pages/ProductDetail.tsx 的 guanlanReadiness 保持一致：
 * 只依据服务端返回的 status 派生 label/description/className，不写死"已完成"等乐观文案。
 */
import type { ContentAssetCanonicalJobStatus } from './client'
import { mapContentAssetJobPresentation } from './client'

export interface StatusPresentation {
  readonly label: string
  readonly description: string
  readonly className: string
}

/** POST /content-assets/generations 任务状态 → 中文展示。 */
export function contentAssetJobStatusPresentation(status: ContentAssetCanonicalJobStatus): StatusPresentation {
  const presentation = mapContentAssetJobPresentation(status)
  if (presentation === 'COMPLETED') {
    return {
      label: '已完成',
      description: '内容资产已生成，可在内容库中查看与下载。',
      className: 'bg-success/10 text-success',
    }
  }
  if (presentation === 'FAILED') {
    return {
      label: '生成失败',
      description: '任务未能完成，请重试或联系管理员。',
      className: 'bg-red-50 text-red-700',
    }
  }
  if (presentation === 'CANCELLED') {
    return {
      label: '已取消',
      description: '任务已按请求取消，未生成内容。',
      className: 'bg-sand-100 text-sand-600',
    }
  }
  if (presentation === 'RUNNING') {
    return {
      label: '正在生成',
      description: '系统正在处理，请稍候；关闭窗口后仍会继续在后台运行。',
      className: 'bg-pine-50 text-pine-700',
    }
  }
  return {
    label: '排队中',
    description: '任务已提交，正在等待系统开始处理。',
    className: 'bg-sand-100 text-sand-600',
  }
}

/** GET /api/v1/assets 返回的内容资产生命周期状态。 */
export type ContentLibraryAssetStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ARCHIVED'

/** canonical 内容资产（/api/v1/assets）status → 中文展示。 */
export function contentAssetLibraryStatusPresentation(status: ContentLibraryAssetStatus): StatusPresentation {
  if (status === 'DRAFT') {
    return { label: '草稿', description: '尚未提交审核。', className: 'bg-sand-100 text-sand-600' }
  }
  if (status === 'PENDING_REVIEW') {
    return { label: '待审核', description: '已生成，等待人工审核后可用于外发。', className: 'bg-amber-100 text-amber-700' }
  }
  if (status === 'APPROVED') {
    return { label: '已通过', description: '审核通过，可用于外发。', className: 'bg-success/10 text-success' }
  }
  return { label: '已归档', description: '已归档，默认列表中不再显示。', className: 'bg-sand-100 text-sand-500' }
}

/** GET /api/v1/assets 返回的资产种类。 */
export type ContentLibraryAssetKind = 'COPY' | 'IMAGE' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN' | 'DOCUMENT'

export const CONTENT_ASSET_KIND_LABEL: Readonly<Record<ContentLibraryAssetKind, string>> = {
  COPY: '文案',
  IMAGE: '图片',
  POSTER: '海报',
  VIDEO: '视频',
  DIGITAL_HUMAN: '数字人',
  DOCUMENT: '手册',
}
