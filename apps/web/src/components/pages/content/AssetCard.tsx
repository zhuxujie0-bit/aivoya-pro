import { getCanonicalAssetPresentation } from './mapCanonicalAsset'
/**
 * 资产卡片（content.md §2）：封面按类型区分比例，多选 checkbox，性能行 + AI 溯源徽章。
 *
 * 版式基准是产品资料库的 CanonicalProductCard——标题排版、卡体内边距、底部信息行、
 * hover 位移、以及「删除按钮与标题同行」这套结构全部照它对齐，两个库的卡片看起来是同一套东西。
 * 唯一刻意不统一的是封面区高度（这里 180px，产品卡 150px）：内容资产里竖版海报/手册居多，
 * 压到 150 会显示不全。
 */
import {
  useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type SyntheticEvent,
} from 'react'
import { motion } from 'framer-motion'
import {
  BadgeCheck, Clapperboard, FileText, Frame, Image as ImageIcon, Play, ScanFace, Trash2,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ChannelIcon } from '@/components/shared'
import { cn } from '@/lib/utils'
import { createAssetClient } from '@/lib/assets/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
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

/**
 * 六个类型的角标底色必须都是**不透明实色**。
 * 原来一半用色阶（bg-pine-100 / bg-amber-100）、一半用 10% 透明叠加（bg-[#xxx]/10）——
 * 角标浮在封面图上时，透明的那几个会把底图透出来，于是「数字人」看着是透明的、
 * 「海报」「手册」是实心的，同一排角标两种质感。
 * 这里把三个透明值换成它们在白底上的等效实色（10% 前景 + 90% 白），色相不变、不再透图。
 */
const TYPE_TINT: Record<AssetType, string> = {
  copy: 'bg-pine-100 text-pine-700',
  image: 'bg-[#EAF0F5] text-[#2B6C9C]',
  poster: 'bg-amber-100 text-amber-600',
  video: 'bg-[#F9EDEB] text-[#BE4A38]',
  dh: 'bg-[#F4F0EA] text-[#946B2D]',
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

interface AssetCardProps {
  asset: ContentAsset
  index: number
  selected: boolean
  onToggleSelect: (id: string) => void
  onPreview: (asset: ContentAsset) => void
  /**
   * 单资产归档能力（含撤销）。卡片上的 hover 遮罩入口已撤下（见文件头注释与下方卡体说明），
   * 这两个 prop 与其背后的 archiveAsset / restoreAsset 能力刻意保留：归档视图只是从前台隐藏，
   * 能力本身没有下线，重新给它一个入口时不需要再改接口。
   */
  onArchive: (asset: ContentAsset) => void
  onRestore?: (asset: ContentAsset) => void
  /** 打开删除二次确认；确认浮层由 Content.tsx 以网格兄弟节点的身份渲染。 */
  onDelete: (asset: ContentAsset) => void
  onImageError?: (asset: ContentAsset, error: unknown) => void
  /** 封面地址过期后重签成功时回调，由列表把新地址写回该资产（见 handleImageError）。 */
  onCoverRefreshed?: (asset: ContentAsset, url: string) => void
  /** 测试注入；生产环境省略，内部按需 createAssetClient()。 */
  assetClient?: Pick<ReturnType<typeof createAssetClient>, 'getAssetDownload'>
}

/*
  onArchive / onRestore 刻意不在这里解构：卡片上已经没有归档入口了，但接口保留（见 AssetCardProps
  上的说明），解构出来只会变成一个未使用变量。
*/
export function AssetCard({
  // onToggleSelect 保留在 props 接口里但不再解构：卡片上的多选入口已撤，
  // 调用方仍在传值，删接口会牵动 Content.tsx 与批量条，不属于本次范围。
  asset, index, selected, onPreview, onDelete, onImageError, onCoverRefreshed,
  assetClient: injectedClient,
}: AssetCardProps) {
  const { t } = useLanguage()
  const presentation = getCanonicalAssetPresentation(asset)
  const TypeIcon = TYPE_ICON[asset.type]
  const [failedCover, setFailedCover] = useState<string | undefined>()
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const coverBoxRef = useRef<HTMLDivElement>(null)
  const imageFailed = Boolean(asset.cover && failedCover === asset.cover)
  const canLightbox = LIGHTBOX_TYPES.has(asset.type)
  const ownClient = useMemo(() => createAssetClient(), [])
  const assetClient = injectedClient ?? ownClient
  // 已有生成封面时优先用它；只有真的没有封面、且是 mp4 视频，才取 inline 签名 URL
  // 让浏览器用首帧当封面——已归档资产不再签发下载地址，跳过请求。
  const needsVideoCover = !asset.cover
    && asset.mimeType === 'video/mp4' && asset.assetStatus !== 'ARCHIVED'

  // 存「资产 id + 取到的地址」而不是直接存 url：needsVideoCover 变 false（比如切到了已有生成
  // 封面的资产）时，videoCoverUrl 靠下面这行派生自动回落为 undefined，不用在 effect 里同步 setState。
  const [fetchedVideoCover, setFetchedVideoCover] = useState<{ assetId: string; url: string } | undefined>()
  const videoCoverUrl = needsVideoCover && fetchedVideoCover?.assetId === asset.id
    ? fetchedVideoCover.url
    : undefined

  // 元数据到达前一律按 cover 渲染，避免闪烁；naturalWidth/videoWidth 就绪后才可能切到 contain-blur。
  // 换了封面来源（新资产、封面重新生成）时要先退回 cover，等新媒体的元数据到达后再判定，不沿用
  // 上一张封面留下的 contain-blur 状态：用 coverKey 给封面来源定版本，key 一变、还没写入新的
  // fitState 之前，coverFit 就先落回 'cover'，不用专门的重置 effect。
  const [fitState, setFitState] = useState<{ key: string; fit: CoverFit } | null>(null)
  const coverKey = `${asset.cover ?? ''}|${videoCoverUrl ?? ''}`
  const coverFit = fitState?.key === coverKey ? fitState.fit : 'cover'

  const handleDeleteClick = (event: MouseEvent<HTMLButtonElement>) => {
    // 卡片本体的 onClick 会打开预览抽屉，删除按钮的点击不能顺带把它带出来。
    event.preventDefault()
    event.stopPropagation()
    onDelete(asset)
  }

  /**
   * 封面加载失败时先重新签一次地址再放弃。
   *
   * asset.cover 是 getAssetDownload 签发的**有时效**地址，列表在进入页面时一次性为每张海报
   * 都签好。页面一停留久、或者用缓存回放了一份早先取到的列表，这些地址就会陆续过期，
   * 卡片直接翻成"图片暂时无法加载"——而用户手动刷新整页之后又好了（铭哥实测如此），
   * 正说明图片本身在，只是那把钥匙过期了。既然刷新页面能解决，就没有理由要求用户去刷新：
   * 这里就地重签一次，拿到新地址即恢复；重签仍失败才认定为真的加载不了。
   * 只重试一次，避免坏图把请求打成循环。
   */
  const retriedCoverRef = useRef<string | undefined>(undefined)
  const handleImageError = (event: SyntheticEvent<HTMLImageElement>) => {
    const staleCover = asset.cover
    if (staleCover && retriedCoverRef.current !== staleCover && asset.assetStatus !== 'ARCHIVED') {
      retriedCoverRef.current = staleCover
      void assetClient.getAssetDownload(asset.id)
        .then(({ url }) => {
          // 地址没变说明不是过期问题，按失败处理，别再空转。
          if (url === staleCover) throw new Error('COVER_UNCHANGED')
          onCoverRefreshed?.(asset, url)
        })
        .catch(() => {
          setFailedCover(staleCover)
          onImageError?.(asset, event.nativeEvent)
        })
      return
    }
    setFailedCover(staleCover)
    onImageError?.(asset, event.nativeEvent)
  }

  const applyCoverFit = (mediaWidth: number, mediaHeight: number) => {
    const box = coverBoxRef.current?.getBoundingClientRect()
    const boxWidth = box?.width || FALLBACK_BOX_WIDTH
    const boxHeight = box?.height || FALLBACK_BOX_HEIGHT
    setFitState({ key: coverKey, fit: resolveCoverFit(mediaWidth, mediaHeight, boxWidth, boxHeight) })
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
    if (!needsVideoCover) return
    const controller = new AbortController()
    let cancelled = false
    void assetClient.getAssetDownload(asset.id, controller.signal, 'inline')
      .then((result) => { if (!cancelled) setFetchedVideoCover({ assetId: asset.id, url: result.url }) })
      .catch(() => { /* 取不到签名 URL 时维持现有占位，不打断卡片渲染 */ })
    return () => { cancelled = true; controller.abort() }
  }, [asset.id, assetClient, needsVideoCover])

  // 演示资产只在本地存在（服务端无记录），不可拖拽改归类。
  // 注意：HTML5 拖拽挂在普通 div 上——framer-motion 会拦截 motion 组件的 onDragStart。
  return (
    <div>
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 11) * 0.05, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      // 位移交给 Framer（原来是 CSS hover:-translate-y-0.5），和产品卡 whileHover={{ y: -2 }} 同一套动效。
      whileHover={{ y: -2 }}
      onClick={() => onPreview(asset)}
      className={cn(
        'group relative flex h-full min-h-0 cursor-pointer flex-col overflow-hidden rounded-lg border bg-white shadow-card transition-shadow duration-fast hover:shadow-raised',
        selected ? 'border-pine-600 ring-1 ring-pine-600/30' : 'border-sand-200',
      )}
    >
      {/* ================= 封面区 ================= */}
      {/*
        封面吸收卡片的剩余高度（`flex-1`），文字区保持内容高度。
        上一版把封面钉死 180px、文字区去掉 flex-1 之后，等高网格里多出来的空间
        全部堆在卡片底部——上紧下空。图片类卡片的通行解法是反过来：文字区定高保证
        三行节奏一致，弹性留给图片（Pinterest / Unsplash / Dribbble / Behance 都是
        这个结构），因为视线主要落在图上，图大一点只赚不亏。
        min-h 保底 180px，避免某行只有矮卡时封面被压扁。
      */}
      <div ref={coverBoxRef} className="relative min-h-[180px] flex-1 overflow-hidden">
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

        {/*
          左上：类型角标。
          这里原本还有一枚悬停才浮现的多选 checkbox，它把类型角标往右挤了 26px，
          于是角标压在封面主体上、被图案盖住。多选唯一的去处是批量归档条，而归档
          视图已经隐藏、归档后的东西用户找不回来——这个入口本身就不该留。
          z-10 是必须的：封面媒体是 absolute inset-0 铺满的，不抬层级角标会被盖住。
        */}
        <div className="absolute left-2 top-2 z-10 flex items-center gap-1.5">
          {/* 纯平面：不加 shadow。角标已是不透明实色，本身就压得住底图，投影只会让它像一枚浮起的按钮、和封面打架。 */}
          <span className={cn('flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium', TYPE_TINT[asset.type])}>
            <TypeIcon size={10} />
            {assetTypeLabel(asset.type, t)}
          </span>
        </div>

        {/* 右上：琥珀表现徽章。删除按钮已搬进卡体与标题同行，这个角落不再有两个元素抢位置。 */}
        <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
          {asset.topBadge && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-pine-950">
              <BadgeCheck size={10} />
              {presentation?.topBadge ? t(presentation.topBadge) : asset.topBadge}
            </span>
          )}
        </div>

        {/*
          这里原来是一条 hover 才升起的遮罩，里面放「预览」和「归档」两个按钮，现已整条撤下：
          - 「预览」和点卡片本体是同一个结果，同一张卡上并存两条通向同一处的路径只会拉长决策时间；
          - 「归档」的去处（归档视图）已从页面收敛，给一个「东西会消失到你找不到的地方」的动作
            比不给更糟；
          - 两个都撤掉之后遮罩本身就是空的。
          渐进展示只适合「低频且用户已知其存在」的操作，这两条都不符合；hover 才出现的目标还要
          先悬停、等动画、再瞄准，获取成本高于常驻控件。
          归档能力本身没有下线：批量操作条仍可归档，onArchive/onRestore 接口保留。
        */}
      </div>

      {/* ================= 卡体 ================= */}
      {/*
        三行（标题 / 渠道语言 / 类型状态）之间的间隔必须相等。原来第二个间隔是
        `mt-auto` 撑开的——它把末行推到卡片底部吸收所有剩余空间，于是三个间隔成了
        6px、20~40px（随卡高浮动）、12px，看上去就是"文字分布不均"。
        三行都是单行定高（标题 truncate、另两行也不换行），卡体高度天然一致，
        不需要 flex-1 + mt-auto 来对齐末行。
      */}
      <div className="flex flex-col p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 truncate text-h3 text-sand-900" title={asset.title}>
            {asset.title}
          </h3>
          {/*
            删除按钮从封面图右上角搬到这里——和产品卡（CanonicalProductCard）完全同一个位置、
            同一套尺寸：22px 容器（= text-h3 的行高）+ 18px 图标 + 透明底。
            卡片本体带 onClick={() => onPreview(asset)}，所以这里必须 preventDefault +
            stopPropagation，否则点删除会顺带把预览抽屉打开。
          */}
          <button
            type="button"
            aria-label={t('content.deleteNamed', { title: asset.title })}
            title={t('content.delete')}
            className="flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md text-sand-400 transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
            onClick={handleDeleteClick}
          >
            <Trash2 size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 flex min-w-0 items-center gap-1.5 truncate text-caption text-sand-500">
          {/*
            市场和语言都可能没有值。原来空值会渲染成「未设置」，于是常态是
            「通用 未设置 · en-US」——两个占位词加一个语言代码，三样都不是给用户看的。
            现在空的就整段省略，分隔点也只在两边都有内容时才出现。
          */}
          {asset.channel === 'general' ? <span>{t('content.general')}</span> : <ChannelIcon channel={asset.channel} size={12} />}
          {asset.market && <span>{asset.market}</span>}
          {asset.market && asset.language && <span className="text-sand-300">·</span>}
          {asset.language && <span>{presentation?.language ? t(presentation.language) : asset.language}</span>}
        </div>
        {/* 分隔线上下各 4px，加上 1px 边框视觉上约等于上面两处的 8px，三个间隔才真正齐 */}
        <p className="mt-1 border-t border-sand-200 pt-1 font-mono text-caption text-sand-600">{assetPerformanceLabel(asset, t)}</p>
      </div>
    </motion.article>
    {lightboxSrc && <ContentImageLightbox src={lightboxSrc} alt={asset.title} onClose={() => setLightboxSrc(null)} />}
    </div>
  )
}

function assetTypeLabel(type: AssetType, t: (key: TranslationKey) => string): string {
  const key = Object.hasOwn(TYPE_LABEL_KEYS, type) ? TYPE_LABEL_KEYS[type] : undefined
  return key ? t(key) : (Object.hasOwn(TYPE_LABEL, type) ? TYPE_LABEL[type] : String(type))
}

function assetPerformanceLabel(asset: ContentAsset, t: (key: TranslationKey) => string): string {
  if (!asset.assetKind || !asset.assetStatus) return asset.perf
  const statusKey = Object.hasOwn(STATUS_LABEL_KEYS, asset.assetStatus) ? STATUS_LABEL_KEYS[asset.assetStatus] : undefined
  const status = statusKey ? t(statusKey) : asset.assetStatus
  return `${assetTypeLabel(asset.type, t)} · ${status}`
}
