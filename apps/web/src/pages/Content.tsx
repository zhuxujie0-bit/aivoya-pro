/**
 * 内容资产（content.md）：类型 Tabs + 渠道×市场 FilterBar + 资产网格 + 数字人专区 + 预览 Drawer。
 * 资产与文件夹均来自 canonical apps/api + PostgreSQL；不使用 legacy media 或本地假成功。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { Archive, ChevronDown, FolderInput, FolderPlus, Pencil, SearchX, Sparkles, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyState, FilterBar, PageHeader } from '@/components/shared'
import type { FilterChip } from '@/components/shared'
import { CHANNELS, CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'
import {
  LANGUAGE_OPTIONS, MARKET_OPTIONS, SORT_OPTIONS,
  type AssetType, type ContentAsset, type SortKey,
} from '@/components/pages/content/data'
import { AssetClientError, createAssetClient, type AssetFolderView } from '@/lib/assets/client'
import { copyCanonicalAssetPresentation, mapCanonicalAsset } from '@/components/pages/content/mapCanonicalAsset'
import { AssetCard } from '@/components/pages/content/AssetCard'
import { ProductFolders, UNCLASSIFIED_PRODUCT } from '@/components/pages/content/ProductFolders'
import { AssetPreviewDrawer } from '@/components/pages/content/AssetPreviewDrawer'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { listProducts, type ProductView } from '@/lib/products/client'
import { track, trackError } from '@/lib/telemetry'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey, type TranslationVars } from '@/i18n/types'

type TabKey = AssetType | 'all'

const TABS: readonly { key: TabKey; labelKey: TranslationKey }[] = [
  { key: 'all', labelKey: 'content.all' },
  { key: 'poster', labelKey: 'content.assetTypePoster' },
  { key: 'document', labelKey: 'content.assetTypeDocument' },
  { key: 'video', labelKey: 'content.assetTypeVideo' },
]

type Translate = (key: TranslationKey, vars?: TranslationVars) => string
type AssetAction = 'archive' | 'restore' | 'move' | 'folder'

const ASSET_PERMISSION_ERROR_KEYS: Record<AssetAction, TranslationKey> = {
  archive: 'content.noArchivePermission',
  restore: 'content.noRestorePermission',
  move: 'content.noMovePermission',
  folder: 'content.noFolderPermission',
}

const MARKET_LABEL_KEYS: Readonly<Record<string, TranslationKey>> = {
  [originalText('德国')]: 'content.marketGermany',
  [originalText('美国')]: 'content.marketUnitedStates',
  [originalText('墨西哥')]: 'content.marketMexico',
  [originalText('波兰')]: 'content.marketPoland',
  [originalText('阿联酋')]: 'content.marketUae',
  [originalText('越南')]: 'content.marketVietnam',
  [originalText('巴西')]: 'content.marketBrazil',
  [originalText('全球')]: 'content.marketGlobal',
  [originalText('通用')]: 'content.general',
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

export default function Content() {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const assetClient = useMemo(() => createAssetClient(), [])
  const [tab, setTab] = useState<TabKey>('all')
  const [search, setSearch] = useState('')
  const [channels, setChannels] = useState<ChannelKey[]>([])
  const [market, setMarket] = useState('all')
  const [language, setLanguage] = useState('all')
  const [product, setProduct] = useState('all')
  const [sort, setSort] = useState<SortKey>('updated')
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const [preview, setPreview] = useState<ContentAsset | null>(null)
  const [assets, setAssets] = useState<readonly ContentAsset[]>([])
  const [assetsLoaded, setAssetsLoaded] = useState(false)
  const [assetsError, setAssetsError] = useState<unknown | null>(null)
  const [view, setView] = useState<'active' | 'archived'>('active')
  const [archivedAssets, setArchivedAssets] = useState<readonly ContentAsset[]>([])
  const [archivedLoaded, setArchivedLoaded] = useState(false)
  const [archivedError, setArchivedError] = useState<unknown | null>(null)
  const analyzedProducts = useAnalyzedProducts()
  const [folders, setFolders] = useState<readonly AssetFolderView[]>([])
  const [folderError, setFolderError] = useState<unknown | null>(null)
  const [canonicalProducts, setCanonicalProducts] = useState<readonly ProductView[]>([])
  const [productsLoaded, setProductsLoaded] = useState(false)
  const [productError, setProductError] = useState<unknown | null>(null)
  const [activeFolder, setActiveFolder] = useState<string | null>(null)
  const [folderDialogOpen, setFolderDialogOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  // 非 null = 弹窗处于「重命名」模式（复用同一个弹窗，避免另起一套 UI）。
  const [renamingFolder, setRenamingFolder] = useState<AssetFolderView | null>(null)
  const [savingFolder, setSavingFolder] = useState(false)
  const assetDeepLinkId = searchParams.get('assetId')?.trim() ?? ''
  const [assetDeepLinkState, setAssetDeepLinkState] = useState<'idle' | 'loading' | 'not_found' | 'forbidden' | 'error'>('idle')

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
      setAssets(items)
      setAssetsError(null)
    } catch (error) {
      setAssetsError(error)
    }
    setAssetsLoaded(true)
  }, [assetClient])

  const loadFolders = useCallback(async () => {
    try {
      setFolders((await assetClient.listFolders()).items)
      setFolderError(null)
    } catch (error) {
      setFolderError(error)
    }
  }, [assetClient])

  const loadArchivedAssets = useCallback(async () => {
    try {
      const items: ContentAsset[] = []
      const seen = new Set<string>()
      let cursor: string | undefined
      while (true) {
        const result = await assetClient.listAssets({ cursor, limit: 100, status: 'ARCHIVED' })
        items.push(...result.items.map(mapCanonicalAsset))
        if (!result.nextCursor) break
        if (seen.has(result.nextCursor)) throw new AssetClientError('REPEATED_CURSOR')
        seen.add(result.nextCursor)
        cursor = result.nextCursor
      }
      setArchivedAssets(items)
      setArchivedError(null)
    } catch (error) {
      setArchivedError(error)
    } finally {
      setArchivedLoaded(true)
    }
  }, [assetClient])

  useEffect(() => {
    void Promise.resolve().then(loadAssets)
    void Promise.resolve().then(loadFolders)
  }, [loadAssets, loadFolders])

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
    if (view === 'archived') void loadArchivedAssets()
  }, [loadArchivedAssets, view])

  useEffect(() => {
    if (!assetDeepLinkId || view === 'archived') return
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
  }, [assetDeepLinkId, assetClient, assets, assetsError, assetsLoaded, view])

  const notify = useCallback((msg: string) => toast.success(msg), [])

  const openCreateFolder = useCallback(() => {
    setRenamingFolder(null)
    setNewFolderName('')
    setFolderDialogOpen(true)
  }, [])

  const openRenameFolder = useCallback((folder: AssetFolderView) => {
    setRenamingFolder(folder)
    setNewFolderName(folder.name)
    setFolderDialogOpen(true)
  }, [])

  /** 新建/重命名共用一个弹窗；renamingFolder 决定调用哪个后端接口。 */
  const submitFolderDialog = useCallback(async () => {
    const name = newFolderName.trim()
    if (!name) return
    setSavingFolder(true)
    try {
      const saved = renamingFolder
        ? await assetClient.updateFolder(renamingFolder.id, { version: renamingFolder.version, name }, crypto.randomUUID())
        : await assetClient.createFolder(name, crypto.randomUUID())
      setFolders((previous) => renamingFolder
        ? previous.map((folder) => folder.id === saved.id ? saved : folder)
        : [saved, ...previous])
      setNewFolderName('')
      setFolderDialogOpen(false)
      if (!renamingFolder) setActiveFolder(saved.id)
      notify(renamingFolder ? tRef.current('content.renamedFolder', { name }) : tRef.current('content.createdFolder', { name }))
      setRenamingFolder(null)
    } catch (error) {
      toast.error(renamingFolder ? tRef.current('content.renameFailed') : tRef.current('content.createFailed'), { description: assetErrorMessage(error, 'folder', tRef.current) })
    } finally {
      setSavingFolder(false)
    }
  }, [assetClient, newFolderName, notify, renamingFolder])

  // 无二次确认：删文件夹不删资产（资产回到未分类），后果可逆，直接删 + toast 说清楚发生了什么
  // 比事先弹窗问一句更有用。
  const handleArchiveFolder = useCallback(async (folder: AssetFolderView) => {
    try {
      await assetClient.archiveFolder(folder.id, folder.version, crypto.randomUUID())
      setFolders((previous) => previous.filter(({ id }) => id !== folder.id))
      setActiveFolder((previous) => previous === folder.id ? null : previous)
      notify(tRef.current('content.archivedFolder', { name: folder.name }))
    } catch (error) {
      toast.error(tRef.current('content.folderArchiveFailed'), { description: assetErrorMessage(error, 'folder', tRef.current) })
    }
  }, [assetClient, notify])

  /** 批量移动选中资产到自定义文件夹：先本地乐观更新，逐个持久化，失败的那份回滚。 */
  const moveSelectedToFolder = useCallback((folder: AssetFolderView) => {
    if (selectedIds.length === 0) return
    const ids = [...selectedIds]
    const previousActiveFolder = activeFolder
    const prevFolderIds = new Map(ids.map((id) => [id, assets.find((a) => a.id === id)?.folderId]))
    setAssets((prev) => prev.map((a) => (ids.includes(a.id) ? copyCanonicalAssetPresentation(a, { ...a, folderId: folder.id }) : a)))
    setSelectedIds([])
    void Promise.allSettled(ids.map((id) => {
      const version = assets.find((asset) => asset.id === id)?.assetVersion
      if (version === undefined) throw new Error('ASSET_VERSION_MISSING')
      return assetClient.updateAssetFolder(id, version, folder.id, crypto.randomUUID())
    })).then((results) => {
      const failedIds = ids.filter((_id, i) => results[i]!.status === 'rejected')
      const savedAssets = new Map(results.flatMap((result) => result.status === 'fulfilled'
        ? [[result.value.id, mapCanonicalAsset(result.value)] as const]
        : []))
      setAssets((previous) => previous.map((asset) => {
        const saved = savedAssets.get(asset.id)
        if (saved) return saved
        return failedIds.includes(asset.id) ? copyCanonicalAssetPresentation(asset, { ...asset, folderId: prevFolderIds.get(asset.id) }) : asset
      }))
      if (failedIds.length > 0) {
        toast.error(tRef.current(failedIds.length === 1 ? 'content.assetMoveFailedOne' : 'content.assetMoveFailedMany', { count: failedIds.length }), { description: tRef.current('content.pleaseRetry') })
      } else {
        notify(tRef.current(ids.length === 1 ? 'content.movedAssetsOne' : 'content.movedAssetsMany', { count: ids.length, name: folder.name }))
      }
      setActiveFolder(savedAssets.size > 0 ? folder.id : previousActiveFolder)
    })
  }, [activeFolder, assetClient, selectedIds, assets, notify])

  /** 单资产归档：服务端成功后才从主列表移除；撤销也调用 canonical restore。 */
  const archiveAsset = useCallback((asset: ContentAsset) => {
    if (asset.assetVersion === undefined) return
    void assetClient.archiveAsset(asset.id, asset.assetVersion, crypto.randomUUID()).then((archived) => {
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

  const restoreAsset = useCallback((asset: ContentAsset) => {
    if (asset.assetVersion === undefined) return
    void assetClient.restoreAsset(asset.id, asset.assetVersion, crypto.randomUUID()).then(() => {
      setArchivedAssets((previous) => previous.filter(({ id }) => id !== asset.id))
      notify(tRef.current('content.restoredAsset', { title: asset.title }))
      void loadAssets()
    }).catch((error: unknown) => toast.error(tRef.current('content.restoreFailed'), { description: assetErrorMessage(error, 'restore', tRef.current) }))
  }, [assetClient, loadAssets, notify])

  const deleteAsset = useCallback((asset: ContentAsset) => {
    if (asset.assetVersion === undefined) return
    if (!window.confirm(t('content.confirmDeleteAsset', { title: asset.title }))) return
    void assetClient.deleteAsset(asset.id, asset.assetVersion, crypto.randomUUID()).then(() => {
      setAssets((previous) => previous.filter(({ id }) => id !== asset.id))
      setSelectedIds((previous) => previous.filter((id) => id !== asset.id))
      if (preview?.id === asset.id) setPreview(null)
      toast.success(tRef.current('content.deletedAsset', { title: asset.title }))
    }).catch((error: unknown) => toast.error(tRef.current('content.deleteFailed'), { description: assetErrorMessage(error, 'archive', tRef.current) }))
  }, [assetClient, preview, t])

  /** 批量归档(真实):移出主列表,4 秒内可撤销恢复 */
  const archiveSelected = useCallback(() => {
    if (selectedIds.length === 0) return
    const targets = assets.filter((asset) => selectedIds.includes(asset.id) && asset.assetVersion !== undefined)
    void Promise.allSettled(targets.map((asset) => assetClient.archiveAsset(
      asset.id, asset.assetVersion!, crypto.randomUUID(),
    ))).then((results) => {
      const succeeded = new Set(targets.filter((_asset, index) => results[index]!.status === 'fulfilled').map(({ id }) => id))
      setAssets((previous) => previous.filter(({ id }) => !succeeded.has(id)))
      setSelectedIds((previous) => previous.filter((id) => !succeeded.has(id)))
      if (succeeded.size > 0) notify(tRef.current(succeeded.size === 1 ? 'content.archivedAssetsOne' : 'content.archivedAssetsMany', { count: succeeded.size }))
      if (succeeded.size < targets.length) {
        const failedCount = targets.length - succeeded.size
        toast.error(tRef.current(failedCount === 1 ? 'content.assetArchiveFailedOne' : 'content.assetArchiveFailedMany', { count: failedCount }))
      }
    })
  }, [assetClient, selectedIds, assets, notify])

  const hasFilters = Boolean(search) || channels.length > 0 || market !== 'all' || language !== 'all' || product !== 'all'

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
    if (activeFolder) list = list.filter((a) => a.folderId === activeFolder)
    else list = list.filter((a) => !a.folderId)
    if (search) list = list.filter((a) => a.title.toLowerCase().includes(search.toLowerCase()))
    if (channels.length > 0) list = list.filter((a) => a.channel !== 'general' && channels.includes(a.channel))
    if (market !== 'all') list = list.filter((a) => a.market === market)
    // 显示层过去把英文标成 en-US，这里曾靠 `language === '英语' && a.language === 'en-US'`
    // 和一个 replace('语','') 的模糊匹配把两套值接回去。显示层改用中文名后两边同源，
    // 直接相等即可；`includes` 仍保留，用于「英语」匹配到「英语(美国)」这类更细的服务端值。
    if (language !== 'all') list = list.filter((a) => a.language === language || a.language.includes(language))
    if (product === UNCLASSIFIED_PRODUCT) list = list.filter((a) => !a.productId)
    else if (product !== 'all') list = list.filter((a) => a.productId === product)
    const sorted = [...list]
    if (sort === 'reply') sorted.sort((a, b) => (b.replyRate ?? -1) - (a.replyRate ?? -1))
    else if (sort === 'adoption') sorted.sort((a, b) => b.adoption - a.adoption)
    else sorted.sort((a, b) => b.updated.localeCompare(a.updated))
    return sorted
  }, [assets, matchesTab, search, channels, market, language, product, sort, activeFolder])

  const resetFilters = () => {
    setSearch('')
    setChannels([])
    setMarket('all')
    setLanguage('all')
    setProduct('all')
  }

  const productNames = useMemo(
    () => Object.fromEntries(canonicalProducts.map(({ id, name }) => [id, name])),
    [canonicalProducts],
  )

  const assetsErrorMessage = assetsError === null ? '' : assetErrorMessage(assetsError, 'archive', t)
  const archivedErrorMessage = archivedError === null ? '' : assetErrorMessage(archivedError, 'archive', t)
  const folderErrorMessage = folderError === null ? '' : assetErrorMessage(folderError, 'folder', t)
  const productErrorMessage = productError === null
    ? ''
    : productError instanceof Error ? productError.message : t('content.productLoadFailed')

  const chips: FilterChip[] = [
    ...channels.map((c) => ({
      key: `ch-${c}`,
      label: CHANNEL_MAP[c].label,
      onRemove: () => setChannels((prev) => prev.filter((x) => x !== c)),
    })),
    ...(market !== 'all' ? [{ key: 'market', label: knownDisplayLabel(market, MARKET_LABEL_KEYS, t), onRemove: () => setMarket('all') }] : []),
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

  const filterSignature = `${tab}|${search}|${channels.join(',')}|${market}|${language}|${product}|${sort}`

  if (view === 'archived') {
    return (
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-4 pb-24">
        <Toaster position="top-right" />
        <PageHeader
          title={t('content.contentAssets')}
          description={archivedError ? t('content.archivedAssetsLoadFailed') : archivedLoaded ? t(archivedAssets.length === 1 ? 'content.archivedAssetCountOne' : 'content.archivedAssetCountMany', { count: archivedAssets.length }) : t('content.archivedAssetsLoading')}
          actions={<Button variant="outline" onClick={() => setView('active')}>{t('content.backToAssetLibrary')}</Button>}
        />
        {archivedAssets.length > 0 ? (
          <div className="grid auto-rows-[330px] grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {archivedAssets.map((asset, index) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                index={index}
                selected={false}
                onToggleSelect={() => {}}
                onPreview={openAssetPreview}
                onArchive={() => {}}
                onRestore={restoreAsset}
                onImageError={reportImageLoadError}
              />
            ))}
          </div>
        ) : archivedError ? (
          <EmptyState icon={SearchX} title={t('content.archivedAssetsLoadFailed')} description={archivedErrorMessage} actionLabel={t('content.retry')} onAction={() => void loadArchivedAssets()} />
        ) : archivedLoaded ? (
          <EmptyState icon={Archive} title={t('content.noArchivedAssets')} description={t('content.archivedAssetsEmptyDescription')} />
        ) : null}
        <AssetPreviewDrawer
          asset={preview}
          onClose={() => setPreview(null)}
          onToast={notify}
          onDownload={trackAssetDownload}
          onRestore={(asset) => { setPreview(null); restoreAsset(asset) }}
          productNames={productNames}
        />
      </motion.div>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-4 pb-24"
    >
      <Toaster position="top-right" />

      {/* Section 0 — PageHeader */}
      <PageHeader
        title={t('content.contentAssets')}
        description={assetsError ? t('content.assetsLoadFailed') : assetsLoaded ? t(tabCounts.all === 1 ? 'content.totalAssetCountOne' : 'content.totalAssetCountMany', { count: tabCounts.all }) : t('content.assetsLoading')}
        actions={
          <>
            <Button variant="outline" className="cursor-pointer" onClick={() => setView('archived')}>
              <Archive size={15} className="mr-1.5" />
              {t('content.archived')}
            </Button>
            <Button variant="outline" className="cursor-pointer" onClick={openCreateFolder}>
              <FolderPlus size={15} className="mr-1.5" />
              {t('content.newFolder')}
            </Button>
            <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => navigate('/products')}>
              <Sparkles size={15} className="mr-1.5" />
              {t('content.goToProductsGenerate')}
            </Button>
          </>
        }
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
        <div className="flex flex-wrap items-center border-b border-sand-200 px-3">
          {TABS.map((tabOption) => (
            <button
              key={tabOption.key}
              type="button"
              onClick={() => setTab(tabOption.key)}
              className={cn(
                'relative cursor-pointer px-3 pb-3 pt-3.5 text-body-sm transition-colors duration-fast',
                tab === tabOption.key ? 'font-medium text-pine-800' : 'text-sand-600 hover:text-sand-900',
              )}
            >
              {t(tabOption.labelKey)}
              <span className={cn('ml-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]', tab === tabOption.key ? 'bg-pine-100 text-pine-700' : 'bg-sand-100 text-sand-500')}>
                {tabCounts[tabOption.key]}
              </span>
              {tab === tabOption.key && (
                <motion.span
                  layoutId="content-tab-indicator"
                  className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-amber-500"
                  transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                />
              )}
            </button>
          ))}
        </div>
        <div className="px-4 py-3">
          <FilterBar
            searchPlaceholder={t('content.searchAssetTitles')}
            searchValue={search}
            onSearchChange={setSearch}
            chips={chips}
            onReset={hasFilters ? resetFilters : undefined}
            total={hasFilters ? filtered.length : tabCounts[tab]}
            filters={
              <>
                {/* 渠道多选 */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className={cn('h-9 cursor-pointer', channels.length > 0 && 'border-pine-600 text-pine-700')}>
                      {t('content.channel')}{channels.length > 0 ? ` · ${channels.length}` : ''}
                      <ChevronDown size={13} className="ml-1 text-sand-400" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-48">
                    {CHANNELS.map((c) => (
                      <DropdownMenuItem
                        key={c.key}
                        className="cursor-pointer"
                        onSelect={(e) => e.preventDefault()}
                        onClick={() =>
                          setChannels((prev) => (prev.includes(c.key) ? prev.filter((x) => x !== c.key) : [...prev, c.key]))
                        }
                      >
                        <Checkbox checked={channels.includes(c.key)} className="mr-2 h-3.5 w-3.5 data-[state=checked]:border-pine-600 data-[state=checked]:bg-pine-600" />
                        <span className="flex-1">{c.label}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>

                <Select value={market} onValueChange={setMarket}>
                  <SelectTrigger size="sm" className="h-9 w-[128px]"><SelectValue placeholder={t('content.targetMarket')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('content.allMarkets')}</SelectItem>
                    {MARKET_OPTIONS.map((m) => (
                      <SelectItem key={m} value={m}>{knownDisplayLabel(m, MARKET_LABEL_KEYS, t)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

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

                <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                  <SelectTrigger size="sm" className="h-9 w-[124px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SORT_OPTIONS.map((s) => (
                      <SelectItem key={s.key} value={s.key}>{sortLabel(s.key, s.label, t)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            }
          />
        </div>
      </motion.div>

      {/* Section 1.5 — 产品文件夹（按 productId 自动分组） */}
      <ProductFolders assets={assets} product={product} onSelect={setProduct} productNames={productNames} />

      {Boolean(folderError || productError) && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">
          {[folderError && t('content.folderLoadFailedWithError', { error: folderErrorMessage }), productError && t('content.productLoadFailedWithError', { error: productErrorMessage })].filter(Boolean).join(t('content.errorSeparator'))}
        </p>
      )}
      {productsLoaded && canonicalProducts.length === 0 && !productError && (
        <p className="text-caption text-sand-500">{t('content.noCanonicalProducts')}</p>
      )}

      {/* Section 1.6 — 我的文件夹（用户自建,点击筛选;移入的资产从默认视图隐藏） */}
      {folders.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-caption text-sand-500">{t('content.myFolders')}</span>
          <button
            type="button"
            onClick={() => setActiveFolder(null)}
            className={`cursor-pointer rounded-full border px-3 py-1 text-caption transition-colors ${activeFolder === null ? 'border-pine-600 bg-pine-50 text-pine-700' : 'border-sand-200 bg-white text-sand-600 hover:border-sand-300'}`}
          >
            {t('content.all')}
          </button>
          {folders.map((f) => (
            <div
              key={f.id}
              className={`group flex cursor-pointer items-center gap-0.5 rounded-full border py-1 pl-3 pr-1 text-caption transition-colors ${activeFolder === f.id ? 'border-pine-600 bg-pine-50 text-pine-700' : 'border-sand-200 bg-white text-sand-600 hover:border-sand-300'}`}
            >
              <button
                type="button"
                onClick={() => setActiveFolder(activeFolder === f.id ? null : f.id)}
                className="cursor-pointer"
              >
                📁 {f.name} · {assets.filter((a) => a.folderId === f.id).length}
              </button>
              <button
                type="button"
                onClick={() => openRenameFolder(f)}
                aria-label={t('content.renameNamed', { name: f.name })}
                className="cursor-pointer rounded-full p-1 text-sand-400 opacity-0 transition-opacity hover:bg-sand-100 hover:text-sand-700 group-hover:opacity-100"
              >
                <Pencil size={11} />
              </button>
              <button
                type="button"
                onClick={() => void handleArchiveFolder(f)}
                aria-label={t('content.archiveNamed', { name: f.name })}
                className="cursor-pointer rounded-full p-1 text-sand-400 opacity-0 transition-opacity hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
              >
                <Archive size={11} />
              </button>
            </div>
          ))}
        </div>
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
              <div key={a.id} className="group/delete relative">
                <AssetCard
                  asset={a}
                  index={i}
                  selected={selectedIds.includes(a.id)}
                  onToggleSelect={toggleSelect}
                  onPreview={openAssetPreview}
                  onArchive={archiveAsset}
                  onImageError={reportImageLoadError}
                />
                <button
                  type="button"
                  aria-label={t('content.deleteNamed', { title: a.title })}
                  title={t('content.delete')}
                  onClick={(event) => { event.stopPropagation(); deleteAsset(a) }}
                  className="absolute right-2 top-2 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-white/95 text-sand-500 opacity-0 shadow-card transition-colors hover:bg-danger/10 hover:text-danger focus:opacity-100 group-hover/delete:opacity-100"
                >
                  <Trash2 size={14} />
                </button>
              </div>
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
            <EmptyState
              icon={Sparkles}
              title={t('content.noContentAssetsYet')}
              description={t('content.noContentAssetsDescription')}
              actionLabel={t('content.goToProductsGenerate')}
              onAction={() => navigate('/products')}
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

      {/* Section 4 — 预览 Drawer */}
      <AssetPreviewDrawer
        asset={preview}
        onClose={() => setPreview(null)}
        onToast={notify}
        onDownload={trackAssetDownload}
        onArchive={(asset) => { setPreview(null); archiveAsset(asset) }}
        productNames={productNames}
      />

      {/* 新建/重命名文件夹弹窗（同一个弹窗按 renamingFolder 是否非空切换文案与目标接口） */}
      <AnimatePresence>
        {folderDialogOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 flex items-center justify-center bg-pine-950/40 backdrop-blur-sm"
            onClick={() => { setFolderDialogOpen(false); setRenamingFolder(null) }}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-sm rounded-xl border border-sand-200 bg-white p-5 shadow-overlay"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="mb-1 text-body font-semibold text-sand-900">{renamingFolder ? t('content.renameFolder') : t('content.newFolder')}</h3>
              <p className="mb-4 text-caption text-sand-500">
                {renamingFolder ? t('content.renameFolderDescription') : t('content.newFolderDescription')}
              </p>
              <input
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitFolderDialog() }}
                placeholder={t('content.folderNameExample')}
                className="mb-4 w-full rounded-lg border border-sand-200 px-3 py-2 text-body-sm outline-none focus:border-pine-500 focus:ring-2 focus:ring-pine-100"
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="cursor-pointer"
                  onClick={() => { setFolderDialogOpen(false); setNewFolderName(''); setRenamingFolder(null) }}
                >
                  {t('content.cancel')}
                </Button>
                <Button
                  size="sm"
                  className="cursor-pointer"
                  onClick={() => void submitFolderDialog()}
                  disabled={!newFolderName.trim() || savingFolder}
                >
                  {renamingFolder ? t('content.save') : t('content.create')}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 多选批量操作条 */}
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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="cursor-pointer" disabled={folders.length === 0} title={folders.length === 0 ? t('content.createFolderFirst') : t('content.moveToFolder')}>
                  <FolderInput size={13} className="mr-1.5" />
                  {t('content.move')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {folders.map((f) => (
                  <DropdownMenuItem key={f.id} className="cursor-pointer" onClick={() => moveSelectedToFolder(f)}>
                    {f.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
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

function sortLabel(sort: SortKey, fallback: string, t: Translate): string {
  const keys: Record<SortKey, TranslationKey> = {
    reply: 'content.sortByReplyRate',
    adoption: 'content.sortByAdoptionRate',
    updated: 'content.sortRecentlyUpdated',
  }
  const key = Object.hasOwn(keys, sort) ? keys[sort] : undefined
  return key ? t(key) : fallback
}

function sortSummaryLabel(sort: SortKey, t: Translate): string {
  const keys: Record<SortKey, TranslationKey> = {
    reply: 'content.replyRate',
    adoption: 'content.adoptionRate',
    updated: 'content.recentlyUpdated',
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
