/**
 * 内容资产（收敛版，2026-09）：纯结果库——只负责「看」与「找」。类型切换 + 搜索/产品/语言
 * 三个筛选 + 产品文件夹分组 + 资产网格 + 预览 Drawer + 下载；渠道/市场/排序筛选、归档视图、
 * 自建文件夹、生成入口均已从本页收敛（后端能力未删，只是前台不再暴露入口）。
 * 资产均来自 canonical apps/api + PostgreSQL；不使用 legacy media 或本地假成功。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { Archive, LoaderCircle, SearchX, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyState, FilterBar, PageHeader } from '@/components/shared'
import type { FilterChip } from '@/components/shared'
import { cn } from '@/lib/utils'
import {
  LANGUAGE_OPTIONS,
  type AssetType, type ContentAsset, type SortKey,
} from '@/components/pages/content/data'
import { AssetClientError, createAssetClient } from '@/lib/assets/client'
import { copyCanonicalAssetPresentation, mapCanonicalAsset } from '@/components/pages/content/mapCanonicalAsset'
import { AssetCard } from '@/components/pages/content/AssetCard'
import { ProductFolders, UNCLASSIFIED_PRODUCT } from '@/components/pages/content/ProductFolders'
import { AssetPreviewDrawer } from '@/components/pages/content/AssetPreviewDrawer'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { listProducts, type ProductView } from '@/lib/products/client'
import { track, trackError } from '@/lib/telemetry'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey, type TranslationVars } from '@/i18n/types'
import { invalidateResourceCache, readResourceCache, writeResourceCache } from '@/lib/cache/resource-cache'

// 资产列表整体作为一份资源缓存。归档/删除/批量操作后必须让它失效，
// 否则切走再回来读到的仍是操作之前的列表。
const ASSETS_CACHE_KEY = 'content:assets'

type TabKey = AssetType | 'all'

const TABS: readonly { key: TabKey; labelKey: TranslationKey }[] = [
  { key: 'all', labelKey: 'content.all' },
  { key: 'poster', labelKey: 'content.assetTypePoster' },
  { key: 'document', labelKey: 'content.assetTypeDocument' },
  { key: 'video', labelKey: 'content.assetTypeVideo' },
]

type Translate = (key: TranslationKey, vars?: TranslationVars) => string
type AssetAction = 'archive' | 'restore'

const ASSET_PERMISSION_ERROR_KEYS: Record<AssetAction, TranslationKey> = {
  archive: 'content.noArchivePermission',
  restore: 'content.noRestorePermission',
}

const LANGUAGE_LABEL_KEYS: Readonly<Record<string, TranslationKey>> = {
  [originalText('中文')]: 'content.languageChinese',
  [originalText('英语')]: 'content.languageEnglish',
  [originalText('德语')]: 'content.languageGerman',
  [originalText('西语')]: 'content.languageSpanishShort',
  [originalText('葡语')]: 'content.languagePortugueseShort',
  [originalText('阿语')]: 'content.languageArabicShort',
  [originalText('越南语')]: 'content.languageVietnamese',
  [originalText('通用')]: 'content.general',
}

function assetErrorMessage(error: unknown, action: AssetAction, t: Translate): string {
  if (error instanceof AssetClientError) {
    if (error.status === 409) return t('content.dataUpdatedRetry')
    if (error.status === 403) return t(ASSET_PERMISSION_ERROR_KEYS[action])
    return error.message
  }
  return t('content.requestFailedRetry')
}

/**
 * 「删除中…」这个反馈态至少显示多久。
 *
 * 删除是一次很轻的请求，真机上常常 100–300ms 就回来了，于是转圈和文案在同一帧里
 * 出现又消失——验收时的原话是「几乎没有察觉，太快了」。闪一下比不显示更糟：它只
 * 留下「我是不是没点到」的疑惑。
 *
 * 两种通行处理里选了**最小显示时长**，没选**延迟显示**：
 * - 延迟显示（超过 N 毫秒才出现）适合会遮挡内容的骨架屏/整页 loading，目的是别为
 *   快操作插进一个多余的中间态。这里的反馈只是把确认按钮的文字换掉，不遮挡任何东西，
 *   代价近乎为零；而且这个弹窗是**破坏性操作**的最后一关，用户需要看到「请求确实发出去了」
 *   这一眼，静默地关掉弹窗反而少了一次确认。
 * - 最小显示时长保证它一旦出现就看得清，代价是最多把成功回执推迟 400ms。
 *
 * N 取 400ms 的依据（Miller / Card & Newell 的响应时间阈值，Nielsen 归纳的三档）：
 * - < 100ms 才算「瞬时」，那一档根本不需要反馈；
 * - 100ms – 1s 是「需要反馈、但不需要进度指示」，删除请求正落在这一档，所以该给转圈；
 * - > 1s 才需要进度条。
 * 400ms 稳稳落在第二档内：它高出「一闪而过」的感知门槛（约 300ms 以下的状态变化读起来
 * 是闪烁而不是状态），又远低于 1s 的心流门槛，所以用户看得见它，但不会觉得在等。
 */
const DELETE_FEEDBACK_MIN_VISIBLE_MS = 400

/** 距离 `shownAt` 不足最小显示时长就补齐剩下的时间；已经够久了就立刻返回。 */
function holdUntilVisible(shownAt: number): Promise<void> {
  const remaining = DELETE_FEEDBACK_MIN_VISIBLE_MS - (Date.now() - shownAt)
  if (remaining <= 0) return Promise.resolve()
  return new Promise((resolve) => { window.setTimeout(resolve, remaining) })
}

export default function Content() {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [searchParams] = useSearchParams()
  const assetClient = useMemo(() => createAssetClient(), [])
  const [tab, setTab] = useState<TabKey>('all')
  const [search, setSearch] = useState('')
  const [language, setLanguage] = useState('all')
  const [product, setProduct] = useState('all')
  // 排序固定为「最近更新」——原有的按回复率/采用率排序切换入口已收敛，逻辑保留、UI 不再暴露。
  const sort: SortKey = 'created'
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const [preview, setPreview] = useState<ContentAsset | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ContentAsset | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [assets, setAssets] = useState<readonly ContentAsset[]>([])
  const [assetsLoaded, setAssetsLoaded] = useState(false)
  const [assetsError, setAssetsError] = useState<unknown | null>(null)
  const analyzedProducts = useAnalyzedProducts()
  const [canonicalProducts, setCanonicalProducts] = useState<readonly ProductView[]>([])
  const [productsLoaded, setProductsLoaded] = useState(false)
  const [productError, setProductError] = useState<unknown | null>(null)
  const assetDeepLinkId = searchParams.get('assetId')?.trim() ?? ''
  const [assetDeepLinkState, setAssetDeepLinkState] = useState<'idle' | 'loading' | 'not_found' | 'forbidden' | 'error'>('idle')

  /**
   * 封面地址过期后重签成功时，把新地址写回列表与缓存。
   *
   * 不写回缓存的话，切走再切回来会从缓存里拿回那条**过期**的地址，卡片又变回
   * "图片暂时无法加载"，用户看到的是同一个问题反复出现。
   */
  const applyRefreshedCover = useCallback((asset: ContentAsset, url: string) => {
    setAssets((previous) => {
      const next = previous.map((item) => (
        item.id === asset.id ? copyCanonicalAssetPresentation(item, { ...item, cover: url }) : item
      ))
      writeResourceCache(ASSETS_CACHE_KEY, next)
      return next
    })
  }, [])

  const loadAssets = useCallback(async () => {
    try {
      const items: ContentAsset[] = []
      const seen = new Set<string>()
      let cursor: string | undefined
      while (true) {
        const result = await assetClient.listAssets({ cursor, limit: 100 })
        items.push(...await Promise.all(result.items
          .filter(({ status }) => status !== 'ARCHIVED')
          .map(async (asset) => {
            const mapped = mapCanonicalAsset(asset)
            if (asset.kind !== 'POSTER') return mapped
            try {
              const poster = await assetClient.getAssetDownload(asset.id)
              return copyCanonicalAssetPresentation(mapped, { ...mapped, cover: poster.url })
            } catch {
              return mapped
            }
          })))
        if (!result.nextCursor) break
        if (seen.has(result.nextCursor)) throw new AssetClientError('REPEATED_CURSOR')
        seen.add(result.nextCursor)
        cursor = result.nextCursor
      }
      writeResourceCache(ASSETS_CACHE_KEY, items)
      setAssets(items)
      setAssetsError(null)
    } catch (error) {
      // 失败语义保持原样：这条路径会因为后端游标重复（REPEATED_CURSOR）这类**数据完整性**问题
      // 抛错，那不是网络抖动，必须 fail closed 告诉用户，而不能因为"手头还有一份缓存"就把
      // 错误咽下去——那样用户会对着一份可能不完整的列表毫无察觉。缓存只负责加速，不改变失败语义。
      setAssetsError(error)
    }
    setAssetsLoaded(true)
  }, [assetClient])

  useEffect(() => {
    // 切回本页时先用缓存立刻铺满列表，再决定要不要后台刷新。这一整段取数要分页拉完全部资产、
    // 还要为每张海报各发一次取封面的请求，云端单次往返实测 1.1–2.0 秒——不缓存的话每次切回来
    // 都要把这些重做一遍（铭哥："即使它加载后再切回来，也需要重新加载"）。
    const cached = readResourceCache<readonly ContentAsset[]>(ASSETS_CACHE_KEY)
    if (cached) {
      setAssets(cached.value)
      setAssetsLoaded(true)
      if (cached.fresh) return
    }
    void Promise.resolve().then(loadAssets)
  }, [loadAssets])

  useEffect(() => {
    let active = true
    void listProducts().then((page) => {
      if (active) { setCanonicalProducts(page.items); setProductError(null) }
    }).catch((error: unknown) => {
      if (active) setProductError(error)
    }).finally(() => { if (active) setProductsLoaded(true) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!assetDeepLinkId) return
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(assetDeepLinkId)) {
      setAssetDeepLinkState('not_found')
      return
    }
    const listed = assets.find((asset) => asset.id === assetDeepLinkId)
    if (listed) {
      setPreview(listed)
      setAssetDeepLinkState('idle')
      return
    }
    if (!assetsLoaded || assetsError) return
    let active = true
    setAssetDeepLinkState('loading')
    void assetClient.getAsset(assetDeepLinkId).then((asset) => {
      if (!active) return
      setPreview(mapCanonicalAsset(asset))
      setAssetDeepLinkState('idle')
    }).catch((error: unknown) => {
      if (!active) return
      setAssetDeepLinkState(error instanceof AssetClientError && error.status === 403 ? 'forbidden' : error instanceof AssetClientError && error.status === 404 ? 'not_found' : 'error')
    })
    return () => { active = false }
  }, [assetDeepLinkId, assetClient, assets, assetsError, assetsLoaded])

  const notify = useCallback((msg: string) => toast.success(msg), [])

  /** 单资产归档：服务端成功后才从主列表移除；撤销也调用 canonical restore。 */
  const archiveAsset = useCallback((asset: ContentAsset) => {
    if (asset.assetVersion === undefined) return
    void assetClient.archiveAsset(asset.id, asset.assetVersion, crypto.randomUUID()).then((archived) => {
      invalidateResourceCache(ASSETS_CACHE_KEY)
      setAssets((prev) => prev.filter((a) => a.id !== asset.id))
      setSelectedIds((prev) => prev.filter((id) => id !== asset.id))
      toast.success(tRef.current('content.archivedAsset', { title: asset.title }), { action: {
        label: tRef.current('content.undo'), onClick: () => {
          void assetClient.restoreAsset(asset.id, archived.version, crypto.randomUUID())
            .then(loadAssets)
            .catch((error: unknown) => toast.error(tRef.current('content.restoreFailed'), { description: assetErrorMessage(error, 'restore', tRef.current) }))
        },
      } })
    }).catch((error: unknown) => toast.error(tRef.current('content.archiveFailed'), { description: assetErrorMessage(error, 'archive', tRef.current) }))
  }, [assetClient, loadAssets])

  /** 打开删除确认弹窗；真正的删除请求在弹窗内确认后由 performDelete 发出。 */
  const requestDeleteAsset = useCallback((asset: ContentAsset) => {
    if (asset.assetVersion === undefined) return
    setDeleteTarget(asset)
  }, [])

  const performDelete = useCallback((asset: ContentAsset) => {
    if (asset.assetVersion === undefined) { setDeleteTarget(null); return }
    setDeleting(true)
    const shownAt = Date.now()
    void (async () => {
      try {
        // 「删除」走的是 DELETE /assets/:id，服务端实现就是 archive（软删除，见 assets.controller.ts
        // 把它转发给 service.archive，旁边还有配套的 restore 端点）。既然可恢复，就必须给撤销入口
        // ——上面的 archiveAsset 一直有，这条路径此前漏了，用户删错只能自己去回收站找。
        // 留的时间也比普通提示长：4 秒不够看清删了什么再决定要不要撤回。
        const archived = await assetClient.deleteAsset(asset.id, asset.assetVersion!, crypto.randomUUID())
        await holdUntilVisible(shownAt)
        invalidateResourceCache(ASSETS_CACHE_KEY)
        setAssets((previous) => previous.filter(({ id }) => id !== asset.id))
        setSelectedIds((previous) => previous.filter((id) => id !== asset.id))
        if (preview?.id === asset.id) setPreview(null)
        toast.success(tRef.current('content.deletedAsset', { title: asset.title }), {
          duration: 10_000,
          action: {
            label: tRef.current('content.undo'),
            onClick: () => {
              void assetClient.restoreAsset(asset.id, archived.version, crypto.randomUUID())
                .then(loadAssets)
                .catch((error: unknown) => toast.error(tRef.current('content.restoreFailed'), {
                  description: assetErrorMessage(error, 'restore', tRef.current),
                }))
            },
          },
        })
        setDeleteTarget(null)
      } catch (error: unknown) {
        await holdUntilVisible(shownAt)
        toast.error(tRef.current('content.deleteFailed'), { description: assetErrorMessage(error, 'archive', tRef.current) })
      } finally {
        setDeleting(false)
      }
    })()
  }, [assetClient, loadAssets, preview])

  /** 批量归档(真实):移出主列表,4 秒内可撤销恢复 */
  const archiveSelected = useCallback(() => {
    if (selectedIds.length === 0) return
    const targets = assets.filter((asset) => selectedIds.includes(asset.id) && asset.assetVersion !== undefined)
    void Promise.allSettled(targets.map((asset) => assetClient.archiveAsset(
      asset.id, asset.assetVersion!, crypto.randomUUID(),
    ))).then((results) => {
      const succeeded = new Set(targets.filter((_asset, index) => results[index]!.status === 'fulfilled').map(({ id }) => id))
      invalidateResourceCache(ASSETS_CACHE_KEY)
      setAssets((previous) => previous.filter(({ id }) => !succeeded.has(id)))
      setSelectedIds((previous) => previous.filter((id) => !succeeded.has(id)))
      if (succeeded.size > 0) notify(tRef.current(succeeded.size === 1 ? 'content.archivedAssetsOne' : 'content.archivedAssetsMany', { count: succeeded.size }))
      if (succeeded.size < targets.length) {
        const failedCount = targets.length - succeeded.size
        toast.error(tRef.current(failedCount === 1 ? 'content.assetArchiveFailedOne' : 'content.assetArchiveFailedMany', { count: failedCount }))
      }
    })
  }, [assetClient, selectedIds, assets, notify])

  const hasFilters = Boolean(search) || language !== 'all' || product !== 'all'

  const tabCounts = useMemo(() => {
    const counts: Record<AssetType | 'all', number> = {
      all: assets.length, copy: 0, image: 0, poster: 0, video: 0, dh: 0, document: 0,
    }
    for (const asset of assets) counts[asset.type] += 1
    counts.video += counts.dh
    return counts
  }, [assets])

  const matchesTab = useCallback((asset: ContentAsset) => {
    if (tab === 'all') return true
    if (tab === 'video') return asset.type === 'video' || asset.type === 'dh'
    return asset.type === tab
  }, [tab])

  const filtered = useMemo(() => {
    let list = assets.filter(matchesTab)
    if (search) list = list.filter((a) => a.title.toLowerCase().includes(search.toLowerCase()))
    // 显示层过去把英文标成 en-US，这里曾靠 `language === '英语' && a.language === 'en-US'`
    // 和一个 replace('语','') 的模糊匹配把两套值接回去。显示层改用中文名后两边同源，
    // 直接相等即可；`includes` 仍保留，用于「英语」匹配到「英语(美国)」这类更细的服务端值。
    if (language !== 'all') list = list.filter((a) => a.language === language || a.language.includes(language))
    if (product === UNCLASSIFIED_PRODUCT) list = list.filter((a) => !a.productId)
    else if (product !== 'all') list = list.filter((a) => a.productId === product)
    // 排序固定为「生成时间，从新到旧」。用完整 ISO 时间戳，不要换回 `updated` 或 `created`：
    // 前者被 mapper 截成了纯日期、后者只到分钟，同一批生成的资产会得到相同的排序键，
    // 排序随即退化成任意顺序（见 ContentAsset.createdAtIso 的说明）。
    return [...list].sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
  }, [assets, matchesTab, search, language, product])

  const resetFilters = () => {
    setSearch('')
    setLanguage('all')
    setProduct('all')
  }

  const productNames = useMemo(
    () => Object.fromEntries(canonicalProducts.map(({ id, name }) => [id, name])),
    [canonicalProducts],
  )

  const assetsErrorMessage = assetsError === null ? '' : assetErrorMessage(assetsError, 'archive', t)
  const productErrorMessage = productError === null
    ? ''
    : productError instanceof Error ? productError.message : t('content.productLoadFailed')

  const chips: FilterChip[] = [
    ...(language !== 'all' ? [{ key: 'lang', label: knownDisplayLabel(language, LANGUAGE_LABEL_KEYS, t), onRemove: () => setLanguage('all') }] : []),
    // 产品 chip 标签解析顺序：真实产品 → 析微分析产品（productName）→ 未知产品；未归类特例
    ...(product !== 'all'
      ? [{
          key: 'prod',
          label: product === UNCLASSIFIED_PRODUCT
            ? t('content.unclassified')
            : productNames[product]
              ?? analyzedProducts.find((p) => p.id === product)?.productName
              ?? product,
          onRemove: () => setProduct('all'),
        }]
      : []),
  ]

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const openAssetPreview = useCallback((asset: ContentAsset) => {
    track('content.asset.preview_click', { assetId: asset.id, assetType: asset.type })
    setPreview(asset)
  }, [])

  const trackAssetDownload = useCallback((asset: ContentAsset) => {
    track('content.asset.download_click', { assetId: asset.id, assetType: asset.type })
  }, [])

  const reportImageLoadError = useCallback((asset: ContentAsset, error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    trackError('content.asset.thumbnail', `${asset.id}: ${detail}`)
  }, [])

  const filterSignature = `${tab}|${search}|${language}|${product}`

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-4 pb-24"
    >
      <Toaster position="top-right" />

      {/* Section 0 — PageHeader（收敛为纯结果库：生成入口已挪到产品资料库） */}
      <PageHeader
        title={t('content.contentAssets')}
        description={assetsError ? t('content.assetsLoadFailed') : assetsLoaded ? t(tabCounts.all === 1 ? 'content.totalAssetCountOne' : 'content.totalAssetCountMany', { count: tabCounts.all }) : t('content.assetsLoading')}
      />
      {assetDeepLinkState === 'loading' && <p className="text-caption text-sand-500">{t('cx-observability.loadingAssetLink')}</p>}
      {assetDeepLinkState === 'not_found' && <p role="alert" className="text-caption text-danger">{t('cx-observability.assetLinkNotFound')}</p>}
      {assetDeepLinkState === 'forbidden' && <p role="alert" className="text-caption text-danger">{t('cx-observability.assetLinkForbidden')}</p>}
      {assetDeepLinkState === 'error' && <p role="alert" className="text-caption text-danger">{t('cx-observability.assetLinkFailed')}</p>}

      {/* Section 1 — Tabs + FilterBar */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-lg border border-sand-200 bg-white shadow-card"
      >
        {/* 类型切换：由 Tabs（下划线 + 动效指示器）收敛为两态 button 组——选中/未选中两种样式，省去动效指示器 */}
        {/*
          与下方筛选行的垂直间距对齐页面标准分组间隔（space-y-4 / gap-4 = 16px，见本组件顶层容器
          与资产网格），而不是原先贴着 1px 分隔线的 10/12px——两组控件功能不同（类型 tab vs 搜索/
          语言/产品筛选），需要看得出是两个分组，不只是靠一条细线区分。
        */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-sand-200 px-3 pt-2.5 pb-4">
          {TABS.map((tabOption) => (
            <button
              key={tabOption.key}
              type="button"
              onClick={() => setTab(tabOption.key)}
              className={cn(
                'cursor-pointer rounded-full px-3 py-1.5 text-body-sm transition-colors duration-fast',
                tab === tabOption.key ? 'bg-pine-800 font-medium text-white' : 'text-sand-600 hover:bg-sand-100 hover:text-sand-900',
              )}
            >
              {t(tabOption.labelKey)}
              <span className={cn('ml-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]', tab === tabOption.key ? 'bg-pine-700 text-white' : 'bg-sand-100 text-sand-500')}>
                {tabCounts[tabOption.key]}
              </span>
            </button>
          ))}
        </div>
        <div className="px-4 pt-4 pb-3">
          <FilterBar
            searchPlaceholder={t('content.searchAssetTitles')}
            searchValue={search}
            onSearchChange={setSearch}
            chips={chips}
            onReset={hasFilters ? resetFilters : undefined}
            total={hasFilters ? filtered.length : tabCounts[tab]}
            filters={
              <>
                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger size="sm" className="h-9 w-[112px]"><SelectValue placeholder={t('content.language')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('content.allLanguages')}</SelectItem>
                    {LANGUAGE_OPTIONS.map((l) => (
                      <SelectItem key={l} value={l}>{knownDisplayLabel(l, LANGUAGE_LABEL_KEYS, t)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select value={product} onValueChange={setProduct}>
                  <SelectTrigger size="sm" className="h-9 w-auto min-w-[150px] max-w-[240px] *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate"><SelectValue placeholder={t('content.relatedProduct')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('content.allProducts')}</SelectItem>
                    {canonicalProducts.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                    {/* 析微分析产品 + 动态文件夹选中项的回显（与 chip 标签同一解析顺序） */}
                    {analyzedProducts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{t('content.analyzedThisTime', { productName: a.productName })}</SelectItem>
                      ))}
                    {product !== 'all'
                      && product !== UNCLASSIFIED_PRODUCT
                      && !canonicalProducts.some((p) => p.id === product)
                      && !analyzedProducts.some((a) => a.id === product) && (
                        <SelectItem value={product}>{product}</SelectItem>
                    )}
                    <SelectItem value={UNCLASSIFIED_PRODUCT}>{t('content.unclassified')}</SelectItem>
                  </SelectContent>
                </Select>
              </>
            }
          />
        </div>
      </motion.div>

      {/* Section 1.5 — 产品文件夹（按 productId 自动分组） */}
      <ProductFolders assets={assets} product={product} onSelect={setProduct} productNames={productNames} />

      {Boolean(productError) && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">
          {t('content.productLoadFailedWithError', { error: productErrorMessage })}
        </p>
      )}
      {productsLoaded && canonicalProducts.length === 0 && !productError && (
        <p className="text-caption text-sand-500">{t('content.noCanonicalProducts')}</p>
      )}

      {/* Section 2 — 资产网格 */}
      <motion.div
        key={filterSignature}
        initial={{ opacity: 0.4 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.25 }}
      >
        {filtered.length > 0 ? (
          <div className="grid auto-rows-[330px] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((a, i) => (
              // 删除按钮原来是叠在封面图右上角的一层覆盖按钮（和琥珀徽章抢同一个角落）。
              // 现在它在卡体内、与标题同行，由 AssetCard 自己渲染，位置与产品资料库的卡片一致。
              <AssetCard
                key={a.id}
                asset={a}
                index={i}
                selected={selectedIds.includes(a.id)}
                onToggleSelect={toggleSelect}
                onPreview={openAssetPreview}
                onArchive={archiveAsset}
                onDelete={requestDeleteAsset}
                onImageError={reportImageLoadError}
                onCoverRefreshed={applyRefreshedCover}
              />
            ))}
          </div>
        ) : !assetsLoaded && !assetsError ? (
          <div className="grid auto-rows-[330px] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label={t('content.loading')}>
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="animate-pulse rounded-lg border border-sand-200 bg-white p-4 shadow-card">
                <div className="mb-3 aspect-[4/5] rounded-md bg-sand-100" />
                <div className="mb-2 h-3.5 w-3/4 rounded bg-sand-100" />
                <div className="h-3 w-1/2 rounded bg-sand-100" />
              </div>
            ))}
          </div>
        ) : assetsError ? (
          <div className="rounded-lg border border-sand-200 bg-white shadow-card">
            <EmptyState
              icon={SearchX}
              title={t('content.contentAssetsLoadFailed')}
              description={assetsErrorMessage}
              actionLabel={t('content.retry')}
              onAction={() => void loadAssets()}
            />
          </div>
        ) : assetsLoaded && assets.length === 0 && !hasFilters ? (
          <div className="rounded-lg border border-sand-200 bg-white shadow-card">
            {/* 生成入口已收敛到产品资料库，这里不再提供跳转按钮 */}
            <EmptyState
              icon={Sparkles}
              title={t('content.noContentAssetsYet')}
              description={t('content.noContentAssetsDescription')}
            />
          </div>
        ) : (
          <div className="rounded-lg border border-sand-200 bg-white shadow-card">
            <EmptyState
              icon={SearchX}
              title={t('content.noMatchingContentAssets')}
              description={t('content.noMatchingContentAssetsDescription')}
              actionLabel={t('content.resetFilters')}
              onAction={resetFilters}
            />
          </div>
        )}
        {filtered.length > 0 && (
          <p className="mt-4 text-center text-caption text-sand-400">
            {contentAssetSummary(filtered.length, tab === 'all' ? null : tabCounts.all, sort, t)}
          </p>
        )}
      </motion.div>

      {/*
        删除确认弹窗：作为整个网格的兄弟节点渲染，而不是塞进某一张卡片内部——Radix 的
        Portal 只搬 DOM，React 合成事件仍按组件树冒泡，放进卡片内部会让弹窗里每次点击
        都顺带触发那张卡片的 onClick（打开预览）。触发按钮的 onClick 已经
        preventDefault + stopPropagation，这里再兜底一层。
      */}
      {deleteTarget && (
        <AlertDialog open onOpenChange={(next) => { if (!next && !deleting) setDeleteTarget(null) }}>
          <AlertDialogContent className="rounded-xl sm:max-w-[440px]">
            <AlertDialogHeader>
              <AlertDialogTitle>{t('content.deleteAssetQuestion')}</AlertDialogTitle>
              <AlertDialogDescription>{t('content.confirmDeleteAsset', { title: deleteTarget.title })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>{t('content.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className="bg-danger text-white hover:bg-danger/90"
                disabled={deleting}
                onClick={(event) => {
                  event.preventDefault()
                  performDelete(deleteTarget)
                }}
              >
                {deleting && <LoaderCircle className="animate-spin" />} {deleting ? t('content.deleting') : t('content.confirmDelete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Section 4 — 预览 Drawer */}
      <AssetPreviewDrawer
        asset={preview}
        onClose={() => setPreview(null)}
        onToast={notify}
        onDownload={trackAssetDownload}
        productNames={productNames}
      />

      {/* 多选批量操作条：「移动」依赖自建文件夹，已随文件夹功能一起收敛，只留「归档」 */}
      <AnimatePresence>
        {selectedIds.length > 0 && (
          <motion.div
            initial={{ y: '120%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '120%', opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-sand-200 bg-white px-4 py-3 shadow-overlay"
          >
            <span className="mr-1 text-body-sm text-sand-800">
              {t('content.selectedPrefix')}{' '}
              <span className="font-mono font-semibold text-pine-700">{selectedIds.length}</span>{' '}
              {t(selectedIds.length === 1 ? 'content.selectedSuffixOne' : 'content.selectedSuffixMany')}
            </span>
            <Button size="sm" variant="outline" className="cursor-pointer" onClick={archiveSelected}>
              <Archive size={13} className="mr-1.5" />
              {t('content.archive')}
            </Button>
            <button type="button" onClick={() => setSelectedIds([])} className="cursor-pointer rounded-md p-1.5 text-sand-400 hover:bg-sand-100 hover:text-sand-700" aria-label={t('content.cancelSelection')}>
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

function knownDisplayLabel(value: string, keys: Readonly<Record<string, TranslationKey>>, t: Translate): string {
  const key = Object.hasOwn(keys, value) ? keys[value] : undefined
  return key ? t(key) : value
}

function sortSummaryLabel(sort: SortKey, t: Translate): string {
  const keys: Record<SortKey, TranslationKey> = {
    reply: 'content.replyRate',
    adoption: 'content.adoptionRate',
    updated: 'content.recentlyUpdated',
    created: 'content.recentlyCreated',
  }
  const key = Object.hasOwn(keys, sort) ? keys[sort] : undefined
  return key ? t(key) : sort
}

function contentAssetSummary(count: number, total: number | null, sort: SortKey, t: Translate): string {
  const sortLabel = sortSummaryLabel(sort, t)
  if (total === null) {
    return t(count === 1 ? 'content.assetSummaryOne' : 'content.assetSummaryMany', { count, sort: sortLabel })
  }
  const key = count === 1
    ? total === 1 ? 'content.filteredAssetSummaryOneOfOne' : 'content.filteredAssetSummaryOneOfMany'
    : total === 1 ? 'content.filteredAssetSummaryManyOfOne' : 'content.filteredAssetSummaryManyOfMany'
  return t(key, { count, total, sort: sortLabel })
}
