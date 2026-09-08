/* eslint-disable react-refresh/only-export-components */
import { Archive, File, FileText, Clapperboard, Image as ImageIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ProductFileView } from '@/lib/products/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { cn } from '@/lib/utils'

/** Legacy Chinese labels remain exported for existing data consumers; rendered UI resolves localized keys below. */
export const PRODUCT_FILE_KIND_LABEL: Record<ProductFileView['kind'], string> = {
  DOCUMENT: originalText('文档'),
  IMAGE: originalText('图片'),
  VIDEO: originalText('视频'),
  ARCHIVE: originalText('压缩包'),
  OTHER: originalText('其他'),
}

export const PRODUCT_FILE_KIND_ICON: Record<ProductFileView['kind'], LucideIcon> = {
  DOCUMENT: FileText,
  IMAGE: ImageIcon,
  VIDEO: Clapperboard,
  ARCHIVE: Archive,
  OTHER: File,
}

export const PRODUCT_FILE_KIND_TINT: Record<ProductFileView['kind'], string> = {
  DOCUMENT: 'bg-pine-100 text-pine-700',
  IMAGE: 'bg-[#2B6C9C]/10 text-[#2B6C9C]',
  VIDEO: 'bg-[#BE4A38]/10 text-[#BE4A38]',
  ARCHIVE: 'bg-amber-100 text-amber-600',
  OTHER: 'bg-sand-100 text-sand-600',
}

const KIND_ORDER: readonly ProductFileView['kind'][] = ['DOCUMENT', 'IMAGE', 'VIDEO', 'ARCHIVE', 'OTHER']

interface ProductFilesPreviewProps {
  /** 该产品当前的资料列表（真实数据）。已删除（DELETED）资料会被过滤，不计入预览。 */
  files: readonly ProductFileView[]
  /** 最多显示的类型图块数，超出的类型合并进「+N」。 */
  maxTiles?: number
  className?: string
}

/**
 * 产品档案卡的「多份资料」预览：一个产品可能挂了规格单、画册、说明书等十几份资料，
 * 逐份铺缩略图既没有素材（后端没有资料级预览图/下载地址），也放不下——
 * 所以按资料类型分组成图块（如「文档 ×3」「图片 ×2」），真实反映有什么、有多少。
 */
export function ProductFilesPreview({ files, maxTiles = 4, className }: ProductFilesPreviewProps) {
  const { t } = useLanguage()
  const visible = files.filter((file) => file.status !== 'DELETED')
  if (visible.length === 0) return null

  const groups = KIND_ORDER
    .map((kind) => ({ kind, count: visible.filter((file) => file.kind === kind).length }))
    .filter((group) => group.count > 0)
  const tiles = groups.slice(0, maxTiles)
  const overflowCount = groups.length > maxTiles
    ? groups.slice(maxTiles).reduce((sum, group) => sum + group.count, 0)
    : 0

  return (
    <div
      className={cn('flex flex-wrap items-center gap-1.5', className)}
      aria-label={t(visible.length === 1 ? 'products.materialTotalOne' : 'products.materialTotalMany', { count: visible.length })}
    >
      {tiles.map((group) => {
        const Icon = PRODUCT_FILE_KIND_ICON[group.kind]
        return (
          <span
            key={group.kind}
            title={t('products.fileKindCount', { kind: t(`products.fileKind.${group.kind}`), count: group.count })}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium',
              PRODUCT_FILE_KIND_TINT[group.kind],
            )}
          >
            <Icon size={11} aria-hidden />
            {t(`products.fileKind.${group.kind}`)}
            {group.count > 1 && <span className="font-mono">×{group.count}</span>}
          </span>
        )
      })}
      {overflowCount > 0 && (
        <span className="inline-flex items-center rounded-md bg-sand-100 px-1.5 py-1 text-[11px] font-medium text-sand-500">
          +{overflowCount}
        </span>
      )}
    </div>
  )
}
