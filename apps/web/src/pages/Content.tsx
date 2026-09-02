/**
 * 内容资产（content.md）：类型 Tabs + 渠道×市场 FilterBar + 资产网格 + 数字人专区 + 预览 Drawer。
 * 资产数据来自 /api/v1/media/assets（真实生成记录）；计数按已加载资产实时统计。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { CHANNELS, CHANNEL_MAP, PRODUCTS, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'
import {
  LANGUAGE_OPTIONS, MARKET_OPTIONS, SORT_OPTIONS,
  type AssetType, type ContentAsset, type SortKey,
} from '@/components/pages/content/data'
import {
  createMediaFolder, deleteMediaFolder, listMediaAssets, listMediaFolders, renameMediaFolder,
  updateMediaAssetFolder, updateMediaAssetProduct, type MediaFolderDto,
} from '@/lib/media/client'
import { mapMediaAsset } from '@/components/pages/content/mapMediaAsset'
import { AssetCard } from '@/components/pages/content/AssetCard'
import { ProductFolders, UNCLASSIFIED_PRODUCT } from '@/components/pages/content/ProductFolders'
import { DigitalHumanSection } from '@/components/pages/content/DigitalHumanSection'
import { AssetPreviewDrawer } from '@/components/pages/content/AssetPreviewDrawer'
import { GenerateContentModal, type GenerateType } from '@/components/pages/content/GenerateContentModal'
import {
  ContentAssetWorkflowDialog,
} from '@/components/pages/content/ContentAssetWorkflowDialog'
import { generationTypeOptions as contentAssetGenerationTypeOptions } from '@/components/pages/content/content-asset-generation-types'
import type { ContentAssetGenerationType } from '@/lib/content-assets/client'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'

type TabKey = AssetType | 'all'

const TABS: readonly { key: TabKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'copy', label: '文案' },
  { key: 'image', label: '图片' },
  { key: 'poster', label: '海报' },
  { key: 'video', label: '视频' },
  { key: 'dh', label: '数字人' },
]

const GENERATE_MENU: readonly GenerateType[] = ['营销文案', '产品图', '视频脚本']

export default function Content() {
  const [tab, setTab] = useState<TabKey>('all')
  const [search, setSearch] = useState('')
  const [channels, setChannels] = useState<ChannelKey[]>([])
  const [market, setMarket] = useState('all')
  const [language, setLanguage] = useState('all')
  const [product, setProduct] = useState('all')
  const [sort, setSort] = useState<SortKey>('updated')
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const [preview, setPreview] = useState<ContentAsset | null>(null)
  const [genOpen, setGenOpen] = useState(false)
  const [contentAssetOpen, setContentAssetOpen] = useState(false)
  const [contentAssetInitialType, setContentAssetInitialType] = useState<ContentAssetGenerationType>()
  const [genType, setGenType] = useState<GenerateType>('营销文案')
  const [assets, setAssets] = useState<readonly ContentAsset[]>([])
  const [assetsLoaded, setAssetsLoaded] = useState(false)
  const [assetsError, setAssetsError] = useState('')
  const analyzedProducts = useAnalyzedProducts()
  // 自定义文件夹（小类归档）：持久化在后端 /api/v1/media/folders，不再是纯本地 state。
  const [folders, setFolders] = useState<readonly MediaFolderDto[]>([])
  const [activeFolder, setActiveFolder] = useState<string | null>(null)
  const [folderDialogOpen, setFolderDialogOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  // 非 null = 弹窗处于「重命名」模式（复用同一个弹窗，避免另起一套 UI）。
  const [renamingFolder, setRenamingFolder] = useState<MediaFolderDto | null>(null)
  const [savingFolder, setSavingFolder] = useState(false)

  const loadAssets = useCallback(async () => {
    const res = await listMediaAssets()
    if (res.ok) {
      setAssets(res.assets.map(mapMediaAsset))
      setAssetsError('')
    } else {
      setAssetsError(res.error.message)
    }
    setAssetsLoaded(true)
  }, [])

  const loadFolders = useCallback(async () => {
    const res = await listMediaFolders()
    // 静默失败:文件夹加载失败不阻塞资产网格；新建/重命名/删除时若服务不可用会再次提示。
    if (res.ok) setFolders(res.folders)
  }, [])

  useEffect(() => {
    void Promise.resolve().then(loadAssets)
    void Promise.resolve().then(loadFolders)
  }, [loadAssets, loadFolders])

  const notify = (msg: string) => toast.success(msg)

  /** 拖拽资产到产品文件夹 → 改 productId（乐观更新，失败回滚）。target='__unclassified__' 表示移出文件夹。 */
  const handleAssetDrop = useCallback((assetId: string, targetProductId: string) => {
    const asset = assets.find((a) => a.id === assetId)
    if (!asset || asset.topBadge === '演示') return
    const nextProductId = targetProductId === UNCLASSIFIED_PRODUCT ? undefined : targetProductId
    const prevProductId = asset.productId
    if ((prevProductId ?? undefined) === nextProductId) return
    setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, productId: nextProductId } : a)))
    void updateMediaAssetProduct(assetId, nextProductId ?? null).then((res) => {
      if (res.ok) {
        notify(`已移动「${asset.title}」`)
      } else {
        // 回滚
        setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, productId: prevProductId } : a)))
        toast.error('移动失败', { description: res.error.message })
      }
    })
  }, [assets])

  const deleteAsset = useCallback((asset: ContentAsset) => {
    setAssets((prev) => prev.filter((a) => a.id !== asset.id))
    setSelectedIds((prev) => prev.filter((id) => id !== asset.id))
    notify(`已删除「${asset.title}」`)
  }, [])

  const openCreateFolder = useCallback(() => {
    setRenamingFolder(null)
    setNewFolderName('')
    setFolderDialogOpen(true)
  }, [])

  const openRenameFolder = useCallback((folder: MediaFolderDto) => {
    setRenamingFolder(folder)
    setNewFolderName(folder.name)
    setFolderDialogOpen(true)
  }, [])

  /** 新建/重命名共用一个弹窗；renamingFolder 决定调用哪个后端接口。 */
  const submitFolderDialog = useCallback(async () => {
    const name = newFolderName.trim()
    if (!name) return
    setSavingFolder(true)
    const res = renamingFolder
      ? await renameMediaFolder(renamingFolder.id, name)
      : await createMediaFolder(name)
    setSavingFolder(false)
    if (!res.ok) {
      toast.error(renamingFolder ? '重命名失败' : '新建失败', { description: res.error.message })
      return
    }
    await loadFolders()
    setNewFolderName('')
    setFolderDialogOpen(false)
    if (!renamingFolder) setActiveFolder(res.folder.id)
    notify(renamingFolder ? `已重命名为「${name}」` : `已新建文件夹「${name}」`)
    setRenamingFolder(null)
  }, [newFolderName, renamingFolder, loadFolders])

  // 无二次确认：删文件夹不删资产（资产回到未分类），后果可逆，直接删 + toast 说清楚发生了什么
  // 比事先弹窗问一句更有用。
  const handleDeleteFolder = useCallback(async (folder: MediaFolderDto) => {
    const affected = assets.filter((a) => a.folderId === folder.id).length
    const res = await deleteMediaFolder(folder.id)
    if (!res.ok) {
      toast.error('删除失败', { description: res.error.message })
      return
    }
    setFolders((prev) => prev.filter((f) => f.id !== folder.id))
    // 服务端已把其下资产的 folderId 清空（回到未归类），本地同步一致，不用重新拉取列表。
    setAssets((prev) => prev.map((a) => (a.folderId === folder.id ? { ...a, folderId: undefined } : a)))
    setActiveFolder((prev) => (prev === folder.id ? null : prev))
    notify(
      affected > 0
        ? `已删除「${folder.name}」，${affected} 个资产已移至未分类`
        : `已删除文件夹「${folder.name}」`,
    )
  }, [assets])

  /** 批量移动选中资产到自定义文件夹：先本地乐观更新，逐个持久化，失败的那份回滚。 */
  const moveSelectedToFolder = useCallback((folder: MediaFolderDto) => {
    if (selectedIds.length === 0) return
    const ids = [...selectedIds]
    const prevFolderIds = new Map(ids.map((id) => [id, assets.find((a) => a.id === id)?.folderId]))
    setAssets((prev) => prev.map((a) => (ids.includes(a.id) ? { ...a, folderId: folder.id } : a)))
    setSelectedIds([])
    setActiveFolder(folder.id)
    void Promise.all(ids.map((id) => updateMediaAssetFolder(id, folder.id))).then((results) => {
      const failedIds = ids.filter((_id, i) => !results[i]!.ok)
      if (failedIds.length > 0) {
        setAssets((prev) => prev.map((a) => (failedIds.includes(a.id) ? { ...a, folderId: prevFolderIds.get(a.id) } : a)))
        toast.error(`${failedIds.length} 份资产移动失败`, { description: '请重试' })
      } else {
        notify(`已移动 ${ids.length} 份资产至「${folder.name}」`)
      }
    })
  }, [selectedIds, assets])

  /** 复制资产:生成一份真实副本(新 id + 「副本」后缀),插入列表最前 */
  const copyAsset = useCallback((asset: ContentAsset) => {
    const copy: ContentAsset = {
      ...asset,
      id: `${asset.id}-copy-${Date.now()}`,
      title: `${asset.title}(副本)`,
      usage: 0,
      adoption: 0,
    }
    setAssets((prev) => [copy, ...prev])
    notify(`已复制「${asset.title}」为新草稿`)
  }, [])

  /** 批量删除(真实):从列表移除所有选中资产 */
  const deleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return
    const ids = new Set(selectedIds)
    setAssets((prev) => prev.filter((a) => !ids.has(a.id)))
    notify(`已删除 ${selectedIds.length} 份资产`)
    setSelectedIds([])
  }, [selectedIds])

  /** 单资产归档(真实):移出主列表,4 秒内可撤销 */
  const archiveAsset = useCallback((asset: ContentAsset) => {
    setAssets((prev) => prev.filter((a) => a.id !== asset.id))
    setSelectedIds((prev) => prev.filter((id) => id !== asset.id))
    toast.success(`已归档「${asset.title}」`, {
      description: '4 秒内可撤销',
      duration: 4000,
      action: {
        label: '撤销',
        onClick: () => {
          setAssets((prev) => [asset, ...prev])
          notify(`已恢复「${asset.title}」`)
        },
      },
    })
  }, [])

  /** 批量归档(真实):移出主列表,4 秒内可撤销恢复 */
  const archiveSelected = useCallback(() => {
    if (selectedIds.length === 0) return
    const ids = new Set(selectedIds)
    const archived = assets.filter((a) => ids.has(a.id))
    setAssets((prev) => prev.filter((a) => !ids.has(a.id)))
    setSelectedIds([])
    toast.success(`已归档 ${archived.length} 份资产`, {
      description: '4 秒内可撤销',
      duration: 4000,
      action: {
        label: '撤销',
        onClick: () => {
          setAssets((prev) => [...archived, ...prev])
          notify(`已恢复 ${archived.length} 份资产`)
        },
      },
    })
  }, [selectedIds, assets])

  const hasFilters = Boolean(search) || channels.length > 0 || market !== 'all' || language !== 'all' || product !== 'all'

  const tabCounts = useMemo(() => {
    const counts: Record<TabKey, number> = { all: assets.length, copy: 0, image: 0, poster: 0, video: 0, dh: 0 }
    for (const asset of assets) counts[asset.type] += 1
    return counts
  }, [assets])

  const filtered = useMemo(() => {
    let list = assets.filter((a) => (tab === 'all' ? true : a.type === tab))
    if (activeFolder) list = list.filter((a) => a.folderId === activeFolder)
    else list = list.filter((a) => !a.folderId)
    if (search) list = list.filter((a) => a.title.toLowerCase().includes(search.toLowerCase()))
    if (channels.length > 0) list = list.filter((a) => channels.includes(a.channel))
    if (market !== 'all') list = list.filter((a) => a.market === market)
    if (language !== 'all') list = list.filter((a) => a.language.includes(language.replace('语', '')) || a.language === language)
    if (product === UNCLASSIFIED_PRODUCT) list = list.filter((a) => !a.productId)
    else if (product !== 'all') list = list.filter((a) => a.productId === product)
    const sorted = [...list]
    if (sort === 'reply') sorted.sort((a, b) => (b.replyRate ?? -1) - (a.replyRate ?? -1))
    else if (sort === 'adoption') sorted.sort((a, b) => b.adoption - a.adoption)
    else sorted.sort((a, b) => b.updated.localeCompare(a.updated))
    return sorted
  }, [assets, tab, search, channels, market, language, product, sort, activeFolder])

  const resetFilters = () => {
    setSearch('')
    setChannels([])
    setMarket('all')
    setLanguage('all')
    setProduct('all')
  }

  const chips: FilterChip[] = [
    ...channels.map((c) => ({
      key: `ch-${c}`,
      label: CHANNEL_MAP[c].label,
      onRemove: () => setChannels((prev) => prev.filter((x) => x !== c)),
    })),
    ...(market !== 'all' ? [{ key: 'market', label: market, onRemove: () => setMarket('all') }] : []),
    ...(language !== 'all' ? [{ key: 'lang', label: language, onRemove: () => setLanguage('all') }] : []),
    // 产品 chip 标签解析顺序：mock PRODUCTS → 析微分析产品（productName）→ 原始 id；未归类特例
    ...(product !== 'all'
      ? [{
          key: 'prod',
          label: product === UNCLASSIFIED_PRODUCT
            ? '未归类'
            : PRODUCTS.find((p) => p.id === product)?.name
              ?? analyzedProducts.find((p) => p.id === product)?.productName
              ?? product,
          onRemove: () => setProduct('all'),
        }]
      : []),
  ]

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const filterSignature = `${tab}|${search}|${channels.join(',')}|${market}|${language}|${product}|${sort}`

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
        title="内容资产"
        description={assetsError ? '资产加载失败' : assetsLoaded ? `共 ${tabCounts.all} 份资产` : '资产加载中…'}
        actions={
          <>
            <Button variant="outline" className="cursor-pointer" onClick={openCreateFolder}>
              <FolderPlus size={15} className="mr-1.5" />
              新建文件夹
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700">
                  <Sparkles size={15} className="mr-1.5" />
                  AI 生成内容
                  <ChevronDown size={13} className="ml-1 opacity-70" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  className="cursor-pointer font-medium text-pine-800"
                  onClick={() => {
                    setContentAssetInitialType(undefined)
                    setContentAssetOpen(true)
                  }}
                >
                  产品内容套装
                </DropdownMenuItem>
                {contentAssetGenerationTypeOptions.map((option) => (
                  <DropdownMenuItem
                    key={option.value}
                    className="cursor-pointer"
                    onClick={() => {
                      setContentAssetInitialType(option.value)
                      setContentAssetOpen(true)
                    }}
                  >
                    {option.label}
                  </DropdownMenuItem>
                ))}
                {GENERATE_MENU.map((t) => (
                  <DropdownMenuItem
                    key={t}
                    className="cursor-pointer"
                    onClick={() => {
                      setGenType(t)
                      setGenOpen(true)
                    }}
                  >
                    {t}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {/* Section 1 — Tabs + FilterBar */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-lg border border-sand-200 bg-white shadow-card"
      >
        <div className="flex flex-wrap items-center border-b border-sand-200 px-3">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={cn(
                'relative cursor-pointer px-3 pb-3 pt-3.5 text-body-sm transition-colors duration-fast',
                tab === t.key ? 'font-medium text-pine-800' : 'text-sand-600 hover:text-sand-900',
              )}
            >
              {t.label}
              <span className={cn('ml-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]', tab === t.key ? 'bg-pine-100 text-pine-700' : 'bg-sand-100 text-sand-500')}>
                {tabCounts[t.key]}
              </span>
              {tab === t.key && (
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
            searchPlaceholder="搜索资产标题…"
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
                      渠道{channels.length > 0 ? ` · ${channels.length}` : ''}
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
                  <SelectTrigger size="sm" className="h-9 w-[128px]"><SelectValue placeholder="目标市场" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部市场</SelectItem>
                    {MARKET_OPTIONS.map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger size="sm" className="h-9 w-[112px]"><SelectValue placeholder="语言" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部语言</SelectItem>
                    {LANGUAGE_OPTIONS.map((l) => (
                      <SelectItem key={l} value={l}>{l}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select value={product} onValueChange={setProduct}>
                  <SelectTrigger size="sm" className="h-9 w-auto min-w-[150px] max-w-[240px] *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate"><SelectValue placeholder="关联产品" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部产品</SelectItem>
                    {PRODUCTS.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                    {/* 析微分析产品 + 动态文件夹选中项的回显（与 chip 标签同一解析顺序） */}
                    {analyzedProducts
                      .filter((a) => !PRODUCTS.some((p) => p.id === a.id))
                      .map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.productName} · 本次分析</SelectItem>
                      ))}
                    {product !== 'all'
                      && product !== UNCLASSIFIED_PRODUCT
                      && !PRODUCTS.some((p) => p.id === product)
                      && !analyzedProducts.some((a) => a.id === product) && (
                        <SelectItem value={product}>{product}</SelectItem>
                    )}
                    <SelectItem value={UNCLASSIFIED_PRODUCT}>未归类</SelectItem>
                  </SelectContent>
                </Select>

                <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                  <SelectTrigger size="sm" className="h-9 w-[124px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SORT_OPTIONS.map((s) => (
                      <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            }
          />
        </div>
      </motion.div>

      {/* Section 1.5 — 产品文件夹（按 productId 自动分组） */}
      <ProductFolders assets={assets} product={product} onSelect={setProduct} onAssetDrop={handleAssetDrop} />

      {/* Section 1.6 — 我的文件夹（用户自建,点击筛选;移入的资产从默认视图隐藏） */}
      {folders.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-caption text-sand-500">我的文件夹:</span>
          <button
            type="button"
            onClick={() => setActiveFolder(null)}
            className={`cursor-pointer rounded-full border px-3 py-1 text-caption transition-colors ${activeFolder === null ? 'border-pine-600 bg-pine-50 text-pine-700' : 'border-sand-200 bg-white text-sand-600 hover:border-sand-300'}`}
          >
            全部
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
                aria-label={`重命名「${f.name}」`}
                className="cursor-pointer rounded-full p-1 text-sand-400 opacity-0 transition-opacity hover:bg-sand-100 hover:text-sand-700 group-hover:opacity-100"
              >
                <Pencil size={11} />
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteFolder(f)}
                aria-label={`删除「${f.name}」`}
                className="cursor-pointer rounded-full p-1 text-sand-400 opacity-0 transition-opacity hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
              >
                <Trash2 size={11} />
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((a, i) => (
              <AssetCard
                key={a.id}
                asset={a}
                index={i}
                selected={selectedIds.includes(a.id)}
                onToggleSelect={toggleSelect}
                onPreview={setPreview}
                onDelete={deleteAsset}
                onCopy={copyAsset}
                onArchive={archiveAsset}
              />
            ))}
          </div>
        ) : !assetsLoaded && !assetsError ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="加载中">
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
              title="内容资产加载失败"
              description={assetsError}
              actionLabel="重试"
              onAction={() => void loadAssets()}
            />
          </div>
        ) : assetsLoaded && assets.length === 0 && !hasFilters ? (
          <div className="rounded-lg border border-sand-200 bg-white shadow-card">
            <EmptyState
              icon={Sparkles}
              title="还没有内容资产"
              description="还没有内容资产，点击右上角生成"
            />
          </div>
        ) : (
          <div className="rounded-lg border border-sand-200 bg-white shadow-card">
            <EmptyState
              icon={SearchX}
              title="没有匹配的内容资产"
              description="当前筛选条件下没有结果。重置筛选，或用 AI 生成一份新的渠道原生内容。"
              actionLabel="重置筛选"
              onAction={resetFilters}
            />
          </div>
        )}
        {filtered.length > 0 && (
          <p className="mt-4 text-center text-caption text-sand-400">
            共 {filtered.length} 份{tab !== 'all' ? `（全部 ${tabCounts.all} 份）` : ''} · 已按{sort === 'reply' ? '回复率' : sort === 'adoption' ? '采用率' : '最近更新'}排序
          </p>
        )}
      </motion.div>

      {/* Section 3 — 数字人专区 */}
      <DigitalHumanSection onToast={notify} />

      {/* Section 4 — 预览 Drawer */}
      <AssetPreviewDrawer
        asset={preview}
        onClose={() => setPreview(null)}
        onToast={notify}
        onRename={(asset, newTitle) => {
          setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, title: newTitle } : a)))
          setPreview((prev) => (prev && prev.id === asset.id ? { ...prev, title: newTitle } : prev))
        }}
        onArchive={(asset) => { setPreview(null); archiveAsset(asset) }}
      />

      {/* AI 生成 Modal */}
      <GenerateContentModal
        open={genOpen}
        type={genType}
        onOpenChange={setGenOpen}
        onSaved={() => {
          void loadAssets()
          toast.success('已保存到内容资产', { description: '待人工审核后可用于外发' })
        }}
      />

      <ContentAssetWorkflowDialog
        open={contentAssetOpen}
        onOpenChange={setContentAssetOpen}
        initialGenerationType={contentAssetInitialType}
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
              <h3 className="mb-1 text-body font-semibold text-sand-900">{renamingFolder ? '重命名文件夹' : '新建文件夹'}</h3>
              <p className="mb-4 text-caption text-sand-500">
                {renamingFolder ? '修改文件夹名称，其中的资产保持不变。' : '把同类素材归类到一个文件夹,便于批量管理。'}
              </p>
              <input
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitFolderDialog() }}
                placeholder="如:Q1 德国活动素材"
                className="mb-4 w-full rounded-lg border border-sand-200 px-3 py-2 text-body-sm outline-none focus:border-pine-500 focus:ring-2 focus:ring-pine-100"
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="cursor-pointer"
                  onClick={() => { setFolderDialogOpen(false); setNewFolderName(''); setRenamingFolder(null) }}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  className="cursor-pointer"
                  onClick={() => void submitFolderDialog()}
                  disabled={!newFolderName.trim() || savingFolder}
                >
                  {renamingFolder ? '保存' : '创建'}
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
              已选 <span className="font-mono font-semibold text-pine-700">{selectedIds.length}</span> 份
            </span>
            <Button size="sm" variant="outline" className="cursor-pointer" onClick={archiveSelected}>
              <Archive size={13} className="mr-1.5" />
              归档
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="cursor-pointer" disabled={folders.length === 0} title={folders.length === 0 ? '先新建一个文件夹' : '移动到文件夹'}>
                  <FolderInput size={13} className="mr-1.5" />
                  移动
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
            <Button size="sm" variant="outline" className="cursor-pointer text-danger hover:text-danger" onClick={deleteSelected}>
              <Trash2 size={13} className="mr-1.5" />
              删除
            </Button>
            <button type="button" onClick={() => setSelectedIds([])} className="cursor-pointer rounded-md p-1.5 text-sand-400 hover:bg-sand-100 hover:text-sand-700" aria-label="取消选择">
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
