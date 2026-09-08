/**
 * 资产卡片（content.md §2）：封面按类型区分比例，hover 遮罩操作，多选 checkbox，性能行 + AI 溯源徽章。
 */
import {
  useEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent,
} from 'react'
import { motion } from 'framer-motion'
import {
  Archive, BadgeCheck, Clapperboard, Eye, FileText, Frame, Image as ImageIcon, Play, RotateCcw, ScanFace,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ChannelIcon } from '@/components/shared'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import { createAssetClient } from '@/lib/assets/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'
import { AiTraceBadge } from './EvidenceBits'
import { ContentImageLightbox } from './ContentImageLightbox'
import { TYPE_LABEL, type AssetType, type ContentAsset } from './data'
import { resolveCoverFit, type CoverFit } from './resolveCoverFit'

/** 封面容器实测不可得时（首帧、jsdom）的近似值——卡片布局大致 16:9。 */
const FALLBACK_BOX_WIDTH = 320
const FALLBACK_BOX_HEIGHT = 180

/**
 * 只有「图片/海报」类资产的封面点击才应该放大成 lightbox；手册（PDF）、视频、数字人卡的封面
 * 点击一律要走外层 onPreview 打开抽屉内嵌预览——这两类资产都可能带 generatedImageArtifactId
 * 生成的 cover 缩略图，不能靠“有没有 cover”来判断该不该开 lightbox。
 */
const LIGHTBOX_TYPES: ReadonlySet<AssetType> = new Set(['image', 'poster'])

const TYPE_ICON: Record<AssetType, LucideIcon> = {
  copy: FileText,
  image: ImageIcon,
  poster: Frame,
  video: Clapperboard,
  dh: ScanFace,
  document: FileText,
}

const TYPE_TINT: Record<AssetType, string> = {
  copy: 'bg-pine-100 text-pine-700',
  image: 'bg-[#2B6C9C]/10 text-[#2B6C9C]',
  poster: 'bg-amber-100 text-amber-600',
  video: 'bg-[#BE4A38]/10 text-[#BE4A38]',
  dh: 'bg-[#946B2D]/10 text-[#946B2D]',
  document: 'bg-pine-100 text-pine-700',
}

const TYPE_LABEL_KEYS: Record<AssetType, TranslationKey> = {
  copy: 'content.assetTypeCopy',
  image: 'content.assetTypeImage',
  poster: 'content.assetTypePoster',
  video: 'content.assetTypeVideo',
  dh: 'content.assetTypeDigitalHuman',
  document: 'content.assetTypeDocument',
}

const STATUS_LABEL_KEYS: Readonly<Record<string, TranslationKey>> = {
  DRAFT: 'content.statusDraft',
  PENDING_REVIEW: 'content.statusPendingReview',
  APPROVED: 'content.statusApproved',
  ARCHIVED: 'content.statusArchived',
}

const TOP_BADGE_KEYS: Readonly<Record<string, TranslationKey>> = {
  [originalText('本地占位')]: 'content.localPlaceholder',
  [originalText('演示')]: 'content.demo',
}

interface AssetCardProps {
  asset: ContentAsset
  index: number
  selected: boolean
  onToggleSelect: (id: string) => void
  onPreview: (asset: ContentAsset) => void
  onArchive: (asset: ContentAsset) => void
  onRestore?: (asset: ContentAsset) => void
  onImageError?: (asset: ContentAsset, error: unknown) => void
  /** 测试注入；生产环境省略，内部按需 createAssetClient()。 */
  assetClient?: Pick<ReturnType<typeof createAssetClient>, 'getAssetDownload'>
}

export function AssetCard({
  asset, index, selected, onToggleSelect, onPreview, onArchive, onRestore, onImageError,
  assetClient: injectedClient,
}: AssetCardProps) {
  const { t } = useLanguage()
  const TypeIcon = TYPE_ICON[asset.type]
  const [failedCover, setFailedCover] = useState<string | undefined>()
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [videoCoverUrl, setVideoCoverUrl] = useState<string | undefined>()
  // 元数据到达前一律按 cover 渲染，避免闪烁；naturalWidth/videoWidth 就绪后才可能切到 contain-blur。
  const [coverFit, setCoverFit] = useState<CoverFit>('cover')
  const coverBoxRef = useRef<HTMLDivElement>(null)
  const imageFailed = Boolean(asset.cover && failedCover === asset.cover)
  const canLightbox = LIGHTBOX_TYPES.has(asset.type)
  const ownClient = useMemo(() => createAssetClient(), [])
  const assetClient = injectedClient ?? ownClient
  // 已有生成封面时优先用它；只有真的没有封面、且是 mp4 视频，才取 inline 签名 URL
  // 让浏览器用首帧当封面——已归档资产不再签发下载地址，跳过请求。
  const needsVideoCover = !asset.cover
    && asset.mimeType === 'video/mp4' && asset.assetStatus !== 'ARCHIVED'

  const handleImageError = (event: SyntheticEvent<HTMLImageElement>) => {
    setFailedCover(asset.cover)
    onImageError?.(asset, event.nativeEvent)
  }

  const applyCoverFit = (mediaWidth: number, mediaHeight: number) => {
    const box = coverBoxRef.current?.getBoundingClientRect()
    const boxWidth = box?.width || FALLBACK_BOX_WIDTH
    const boxHeight = box?.height || FALLBACK_BOX_HEIGHT
    setCoverFit(resolveCoverFit(mediaWidth, mediaHeight, boxWidth, boxHeight))
  }

  // 图片/视频封面的双层渲染：cover 模式只出前景层（宽度基准裁切）；contain-blur 模式先铺一层
  // 模糊放大的同源媒体兜底，再叠一层 object-contain 的前景（高度基准，完整显示，不留灰边）。
  const renderCoverMedia = (
    kind: 'img' | 'video',
    src: string,
    label: string,
    extraForegroundClassName?: string,
  ): ReactNode => {
    const sharedTransition = 'transition-transform duration-slow group-hover:scale-[1.04]'
    const foregroundClassName = cn(
      'relative z-10 h-full w-full',
      coverFit === 'contain-blur' ? 'object-contain' : 'object-cover',
      sharedTransition,
      extraForegroundClassName,
    )
    if (kind === 'img') {
      return (
        <>
          {coverFit === 'contain-blur' && (
            <img src={src} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl" />
          )}
          <img
            src={src}
            alt={label}
            loading="lazy"
            className={foregroundClassName}
            onLoad={(event) => applyCoverFit(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
            onError={handleImageError}
          />
        </>
      )
    }
    return (
      <>
        {coverFit === 'contain-blur' && (
          <video
            src={src}
            preload="metadata"
            muted
            playsInline
            aria-hidden="true"
            className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl"
          />
        )}
        <video
          src={src}
          preload="metadata"
          muted
          playsInline
          aria-label={label}
          className={foregroundClassName}
          onLoadedMetadata={(event) => applyCoverFit(event.currentTarget.videoWidth, event.currentTarget.videoHeight)}
        />
      </>
    )
  }

  useEffect(() => {
    if (!needsVideoCover) { setVideoCoverUrl(undefined); return }
    const controller = new AbortController()
    let cancelled = false
    void assetClient.getAssetDownload(asset.id, controller.signal, 'inline')
      .then((result) => { if (!cancelled) setVideoCoverUrl(result.url) })
      .catch(() => { /* 取不到签名 URL 时维持现有占位，不打断卡片渲染 */ })
    return () => { cancelled = true; controller.abort() }
  }, [asset.id, assetClient, needsVideoCover])

  // 换了封面来源（新资产、封面重新生成）时先退回 cover，等新媒体的元数据到达后再判定，
  // 不沿用上一张封面留下的 contain-blur 状态。
  useEffect(() => { setCoverFit('cover') }, [asset.cover, videoCoverUrl])

  // 演示资产只在本地存在（服务端无记录），不可拖拽改归类。
  // 注意：HTML5 拖拽挂在普通 div 上——framer-motion 会拦截 motion 组件的 onDragStart。
  return (
    <div>
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 11) * 0.05, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      onClick={() => onPreview(asset)}
      className={cn(
        'group relative flex h-full min-h-0 cursor-pointer flex-col overflow-hidden rounded-lg border bg-white shadow-card transition-all duration-fast',
        'hover:-translate-y-0.5 hover:shadow-raised',
        selected ? 'border-pine-600 ring-1 ring-pine-600/30' : 'border-sand-200',
      )}
    >
      {/* ================= 封面区 ================= */}
      <div ref={coverBoxRef} className="relative h-[180px] shrink-0 overflow-hidden">
        {asset.cover && !imageFailed ? (
          canLightbox ? (
            <button
              type="button"
              aria-label={t('content.zoomPreview', { title: asset.title })}
              className="relative h-full w-full cursor-zoom-in"
              onClick={(event) => { event.stopPropagation(); setLightboxSrc(asset.cover!) }}
            >
              {renderCoverMedia('img', asset.cover, asset.title, 'cursor-zoom-in')}
            </button>
          ) : (
            // 手册/视频/数字人卡：封面点击要走外层 onPreview 打开抽屉，不进 lightbox——不包 button，
            // 也不 stopPropagation，让点击冒泡到 motion.article 的 onClick。
            renderCoverMedia('img', asset.cover, asset.title)
          )
        ) : asset.cover ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-sand-100 text-sand-500">
            <ImageIcon size={24} aria-hidden="true" />
            <span className="text-caption">{t('content.imageTemporarilyUnavailable')}</span>
          </div>
        ) : videoCoverUrl ? (
          // 没有生成封面时，用 mp4 首帧兜底当封面：preload=metadata 只拉元数据 + 首帧，不整段下载，
          // 不加 autoPlay/hover 播放——纯当静态封面用。
          renderCoverMedia('video', videoCoverUrl, t('content.assetCover', { title: asset.title }))
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-sand-100 text-sand-500">
            <ImageIcon size={24} aria-hidden="true" />
            <span className="text-caption">{t('content.noPreviewImage')}</span>
          </div>
        )}

        {/* 视频：播放钮 + 时长 */}
        {asset.type === 'video' && (
          <>
            <span className="absolute inset-0 m-auto flex h-11 w-11 items-center justify-center rounded-full bg-pine-950/60 text-white backdrop-blur-sm transition-transform duration-fast group-hover:scale-110">
              <Play size={16} className="ml-0.5" />
            </span>
            {asset.duration && (
              <span className="absolute bottom-2 right-2 rounded bg-pine-950/70 px-1.5 py-0.5 font-mono text-[10px] text-white">
                {asset.duration}
              </span>
            )}
          </>
        )}

        {/* 左上：多选 checkbox + 类型角标 */}
        <div className="absolute left-2 top-2 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <span
            className={cn(
              'flex h-5 w-5 items-center justify-center rounded bg-white/95 shadow-card transition-opacity duration-fast',
              selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
          >
            <Checkbox
              checked={selected}
              onCheckedChange={() => onToggleSelect(asset.id)}
              aria-label={t('content.selectAsset', { title: asset.title })}
              className="h-4 w-4 cursor-pointer border-sand-300 data-[state=checked]:border-pine-600 data-[state=checked]:bg-pine-600"
            />
          </span>
          <span className={cn('flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium', TYPE_TINT[asset.type])}>
            <TypeIcon size={10} />
            {assetTypeLabel(asset.type, t)}
          </span>
        </div>

        {/* 右上：AI 溯源徽章（+ 琥珀表现徽章） */}
        <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
          <AiTraceBadge items={asset.evidence} />
          {asset.topBadge && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-pine-950">
              <BadgeCheck size={10} />
              {knownDisplayLabel(asset.topBadge, TOP_BADGE_KEYS, t)}
            </span>
          )}
        </div>

        {/* hover 遮罩操作（底部升起） */}
        <div
          className="absolute inset-x-0 bottom-0 flex translate-y-full items-center justify-center gap-1.5 bg-gradient-to-t from-pine-950/85 to-pine-950/40 py-2.5 transition-transform duration-base ease-out-expo group-hover:translate-y-0"
          onClick={(e) => e.stopPropagation()}
        >
          {[
            { icon: Eye, labelKey: 'content.preview', act: () => onPreview(asset), danger: false, disabled: false },
            asset.assetStatus === 'ARCHIVED'
              ? asset.archiveRestoreKnown
                ? { icon: RotateCcw, labelKey: 'content.restore', act: () => onRestore?.(asset), danger: false, disabled: false }
                : { icon: RotateCcw, labelKey: 'content.cannotRestore', act: () => {}, danger: false, disabled: true }
              : { icon: Archive, labelKey: 'content.archive', act: () => onArchive(asset), danger: false, disabled: false },
          ].map((a) => (
            <button
              key={a.labelKey}
              type="button"
              onClick={a.act}
              disabled={a.disabled}
              title={t(a.labelKey)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-md backdrop-blur-sm transition-colors duration-fast ${
                a.danger
                  ? 'bg-red-500/25 text-red-100 hover:bg-red-500/50'
                  : 'bg-white/15 text-white hover:bg-white/30'
              }`}
            >
              <a.icon size={14} />
            </button>
          ))}
        </div>
      </div>

      {/* ================= 卡体 ================= */}
      <div className="flex min-h-0 flex-1 flex-col p-3.5">
        <h4 className="truncate text-body-sm font-semibold text-sand-900" title={asset.title}>
          {asset.title}
        </h4>
        <div className="mt-1.5 flex min-w-0 items-center gap-1.5 truncate text-caption text-sand-500">
          {/*
            市场和语言都可能没有值。原来空值会渲染成「未设置」，于是常态是
            「通用 未设置 · en-US」——两个占位词加一个语言代码，三样都不是给用户看的。
            现在空的就整段省略，分隔点也只在两边都有内容时才出现。
          */}
          {asset.channel === 'general' ? <span>{t('content.general')}</span> : <ChannelIcon channel={asset.channel} size={12} />}
          {asset.market && <span>{asset.market}</span>}
          {asset.market && asset.language && <span className="text-sand-300">·</span>}
          {asset.language && <span>{asset.language}</span>}
        </div>
        <p className="mt-auto border-t border-sand-200 pt-2 font-mono text-[11px] text-sand-600">{assetPerformanceLabel(asset, t)}</p>
      </div>
    </motion.article>
    {lightboxSrc && <ContentImageLightbox src={lightboxSrc} alt={asset.title} onClose={() => setLightboxSrc(null)} />}
    </div>
  )
}

function assetTypeLabel(type: AssetType, t: (key: TranslationKey) => string): string {
  const key = TYPE_LABEL_KEYS[type]
  return key ? t(key) : TYPE_LABEL[type] ?? String(type)
}

function assetPerformanceLabel(asset: ContentAsset, t: (key: TranslationKey) => string): string {
  if (!asset.assetKind || !asset.assetStatus) return asset.perf
  const statusKey = STATUS_LABEL_KEYS[asset.assetStatus]
  const status = statusKey ? t(statusKey) : asset.assetStatus
  return `${assetTypeLabel(asset.type, t)} · ${status}`
}

function knownDisplayLabel(value: string, keys: Readonly<Record<string, TranslationKey>>, t: (key: TranslationKey) => string): string {
  const key = keys[value]
  return key ? t(key) : value
}
