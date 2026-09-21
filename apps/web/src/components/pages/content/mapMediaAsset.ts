/**
 * 服务器媒体资产（/api/v1/media/assets）→ UI ContentAsset 的映射（task-4-brief）。
 */
import type { ChannelKey } from '@/data/mock'
import type { MediaAssetDto } from '@/lib/media/client'
import type { AssetType, ContentAsset } from './data'

const TYPE_MAP: Record<MediaAssetDto['type'], AssetType> = {
  poster: 'poster',
  product_image: 'image',
  copy: 'copy',
  script: 'copy',
}

const CHANNEL_KEYS: readonly string[] = ['email', 'linkedin', 'whatsapp', 'landing']

export const MARKET_LANGUAGE: Record<string, string> = {
  德国: '德语',
  美国: '英语',
  墨西哥: '西语',
  波兰: '英语',
  阿联酋: '阿语',
  越南: '越南语',
  巴西: '葡语',
}

export function mapMediaAsset(asset: MediaAssetDto): ContentAsset {
  const lines = asset.textContent?.split('\n').map((l) => l.trim()).filter(Boolean) ?? []
  return {
    id: asset.id,
    type: TYPE_MAP[asset.type],
    title: asset.title,
    channel: CHANNEL_KEYS.includes(asset.channel) ? asset.channel as ChannelKey : 'email',
    market: asset.market,
    language: MARKET_LANGUAGE[asset.market] ?? '通用',
    ...(asset.productId ? { productId: asset.productId } : {}),
    ...(asset.folderId ? { folderId: asset.folderId } : {}),
    ...(asset.fileUrl ? { cover: asset.fileUrl } : {}),
    ...(lines.length > 0 ? { previewLines: lines.slice(0, 3) } : {}),
    usage: 0,
    perf: '新近生成 · 待人工审核',
    adoption: 0,
    updated: asset.createdAt.slice(0, 10),
    ...(asset.demo ? { topBadge: '演示' } : {}),
    evidence: [],
    created: asset.createdAt.replace('T', ' ').slice(0, 16),
    createdAtIso: asset.createdAt,
  }
}
