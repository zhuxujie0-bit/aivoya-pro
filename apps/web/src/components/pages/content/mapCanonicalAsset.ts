/**
 * canonical 内容资产（GET /api/v1/assets → AssetView）→ 内容库卡片/预览用的 ContentAsset。
 * 与 mapMediaAsset.ts（旧 /api/v1/media/assets 演示链路）同构，但源头是真实、可归档、可下载的资产库。
 * 没有真实数据的字段（usage/adoption/evidence 等历史遗留展示位）诚实置零/置空，不编造。
 */
import type { AssetView } from '@aivoya/contracts/assets'
import type { ChannelKey } from '@/data/mock'
import { CONTENT_ASSET_KIND_LABEL, contentAssetLibraryStatusPresentation } from '@/lib/content-assets/status'
import type { AssetType, ContentAsset } from './data'

const KIND_TO_TYPE: Record<AssetView['kind'], AssetType> = {
  COPY: 'copy',
  IMAGE: 'image',
  POSTER: 'poster',
  VIDEO: 'video',
  DIGITAL_HUMAN: 'dh',
  DOCUMENT: 'document',
}

const CANONICAL_CHANNEL_TO_UI: Readonly<Record<string, ChannelKey>> = {
  EMAIL: 'email',
  LINKEDIN: 'linkedin',
  WHATSAPP: 'whatsapp',
  LANDING_PAGE: 'landing',
}

const CONTENT_ASSET_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/u, '') || '/api/v1'

/** 内容资产页只把真实英文产物统一标成 en-US；其它语言保留服务端值，作为英文产物缺失时的展示回退。 */
function displayLanguage(language: string | null): string {
  if (!language) return '未设置'
  return /^(?:en)(?:[-_].*)?$/iu.test(language) || language === '英语' ? 'en-US' : language
}

export function mapCanonicalAsset(asset: AssetView): ContentAsset {
  const version = asset.currentVersion
  const previewLines = version.body
    ? version.body.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 3)
    : []
  const status = contentAssetLibraryStatusPresentation(asset.status)
  const cover = version.generatedImageArtifactId
    ? `${CONTENT_ASSET_API_BASE_URL}/content-assets/artifacts/${encodeURIComponent(version.generatedImageArtifactId)}/content`
    : undefined

  return {
    id: asset.id,
    type: KIND_TO_TYPE[asset.kind],
    title: version.title,
    channel: (version.channel && CANONICAL_CHANNEL_TO_UI[version.channel]) || 'general',
    market: version.market ?? '未设置',
    language: displayLanguage(version.language),
    ...(asset.productId ? { productId: asset.productId } : {}),
    ...(asset.folderId ? { folderId: asset.folderId } : {}),
    ...(cover ? { cover } : {}),
    ...(previewLines.length > 0 ? { previewLines } : {}),
    usage: 0,
    // 旧卡片底部这一行历来展示"表现"数据；canonical 资产没有该统计，
    // 如实展示服务端 kind + status，而不是编造使用次数/回复率。
    perf: `${CONTENT_ASSET_KIND_LABEL[asset.kind]} · ${status.label}`,
    adoption: 0,
    updated: asset.updatedAt.slice(0, 10),
    ...(version.generationTruth === 'LOCAL_PLACEHOLDER' ? { topBadge: '本地占位' } : {}),
    evidence: [],
    created: asset.createdAt.replace('T', ' ').slice(0, 16),
    assetKind: asset.kind,
    assetStatus: asset.status,
    assetVersion: asset.version,
    mimeType: version.mimeType,
    archiveRestoreKnown: asset.status !== 'ARCHIVED' || asset.archivedFromStatus != null,
  }
}
