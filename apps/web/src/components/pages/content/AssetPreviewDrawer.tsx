/**
 * 资产预览 Drawer（content.md §4，右侧 720px）：
 * 大预览 → 元信息表 → 性能卡（mini 柱图近 30 天）→ 证据溯源链 → 底部操作。
 */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Archive, Pencil, Play, Send } from 'lucide-react'
import { Bar, BarChart, ResponsiveContainer } from 'recharts'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { AgentAvatar, ChannelIcon } from '@/components/shared'
import { CHANNEL_MAP, PRODUCTS } from '@/data/mock'
import { EvidenceChainList } from './EvidenceBits'
import { TYPE_LABEL, USAGE_BARS, type ContentAsset } from './data'

const stagger = (i: number) => ({
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: 0.08 + i * 0.06, duration: 0.35, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
})

interface AssetPreviewDrawerProps {
  asset: ContentAsset | null
  onClose: () => void
  onToast: (msg: string) => void
  /** 重命名资产标题(真实:回写列表) */
  onRename?: (asset: ContentAsset, newTitle: string) => void
  /** 归档资产(真实:移出列表可撤销) */
  onArchive?: (asset: ContentAsset) => void
}

export function AssetPreviewDrawer({ asset, onClose, onToast, onRename, onArchive }: AssetPreviewDrawerProps) {
  const navigate = useNavigate()
  const product = asset?.productId ? PRODUCTS.find((p) => p.id === asset.productId) : undefined
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')

  const startEdit = () => {
    if (!asset) return
    setDraftTitle(asset.title)
    setEditing(true)
  }

  const saveEdit = () => {
    if (!asset) return
    const title = draftTitle.trim()
    if (title && title !== asset.title) {
      onRename?.(asset, title)
      onToast(`已重命名为「${title}」`)
    }
    setEditing(false)
  }

  return (
    <Sheet open={asset !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" data-lenis-prevent className="w-full overflow-y-auto bg-sand-50 p-0 sm:max-w-[720px]">
        {asset && (
          <div className="flex min-h-full flex-col">
            <SheetHeader className="border-b border-sand-200 bg-white px-6 py-4">
              <SheetTitle className="flex items-center gap-2 text-h3 text-sand-900">
                <span className="rounded bg-sand-100 px-1.5 py-0.5 text-[10px] font-medium text-sand-600">{TYPE_LABEL[asset.type]}</span>
                {asset.title}
              </SheetTitle>
            </SheetHeader>

            <div className="flex-1 space-y-4 px-6 py-5">
              {/* 大预览 */}
              <motion.div {...stagger(0)} className="overflow-hidden rounded-lg border border-sand-200 bg-white">
                {asset.type === 'copy' ? (
                  <div className="space-y-2.5 px-6 py-5">
                    {(asset.previewLines ?? []).map((l) => (
                      <p key={l} className="text-body leading-relaxed text-sand-800">{l}</p>
                    ))}
                  </div>
                ) : (
                  <div className="relative">
                    <img
                      src={asset.cover ?? './product-gear.png'}
                      alt={asset.title}
                      className="max-h-[360px] w-full object-cover"
                    />
                    {asset.type === 'video' && (
                      <span className="absolute inset-0 m-auto flex h-14 w-14 cursor-pointer items-center justify-center rounded-full bg-pine-950/60 text-white backdrop-blur-sm transition-transform duration-fast hover:scale-110">
                        <Play size={20} className="ml-0.5" />
                      </span>
                    )}
                  </div>
                )}
              </motion.div>

              {/* 元信息表 */}
              <motion.div {...stagger(1)} className="rounded-lg border border-sand-200 bg-white px-5 py-4">
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-body-sm md:grid-cols-3">
                  {[
                    { k: '渠道', v: CHANNEL_MAP[asset.channel].label },
                    { k: '目标市场', v: asset.market },
                    { k: '语言', v: asset.language },
                    { k: '关联产品', v: product?.name ?? '通用' },
                  ].map((m) => (
                    <div key={m.k}>
                      <p className="text-caption text-sand-500">{m.k}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-sand-800">
                        {m.k === '渠道' && <ChannelIcon channel={asset.channel} size={13} />}
                        {m.v}
                      </p>
                    </div>
                  ))}
                  <div>
                    <p className="text-caption text-sand-500">创建者</p>
                    <p className="mt-1"><AgentAvatar agent="zhibi" size={20} showName /></p>
                  </div>
                  <div>
                    <p className="text-caption text-sand-500">创建时间</p>
                    <p className="mt-0.5 font-mono text-caption text-sand-800">{asset.created}</p>
                  </div>
                </div>
              </motion.div>

              {/* 性能卡 */}
              <motion.div {...stagger(2)} className="rounded-lg border border-sand-200 bg-white px-5 py-4">
                <div className="flex items-end justify-between">
                  <div>
                    <p className="text-caption text-sand-500">性能表现</p>
                    <p className="mt-1 font-mono text-data-md text-sand-900">{asset.perf}</p>
                  </div>
                  <p className="text-caption text-sand-500">近 30 天使用次数</p>
                </div>
                <div className="mt-3 h-[96px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={USAGE_BARS.map((v, i) => ({ d: `${i + 1}`, v }))} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
                      <Bar dataKey="v" fill="#265947" radius={[4, 4, 0, 0]} isAnimationActive animationDuration={600} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </motion.div>

              {/* 证据溯源链 */}
              <motion.div {...stagger(3)} className="rounded-lg border border-sand-200 bg-white px-5 py-4">
                <p className="text-body-sm font-semibold text-sand-900">证据溯源链</p>
                <p className="mb-3 mt-0.5 text-caption text-sand-500">AI 生成 · 可溯源 · 共 {asset.evidence.length} 条来源</p>
                <EvidenceChainList items={asset.evidence} />
              </motion.div>
            </div>

            {/* 底部操作 */}
            <div className="sticky bottom-0 flex items-center gap-2 border-t border-sand-200 bg-white px-6 py-4">
              <Button
                className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
                onClick={() => {
                  onClose()
                  navigate('/campaigns')
                }}
              >
                <Send size={14} className="mr-1.5" />
                用于新活动
              </Button>
              {editing ? (
                <>
                  <input
                    autoFocus
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveEdit() }}
                    className="h-9 flex-1 rounded-md border border-sand-300 px-3 text-body-sm outline-none focus:border-pine-500"
                  />
                  <Button variant="outline" size="sm" className="cursor-pointer" onClick={saveEdit}>保存</Button>
                  <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => setEditing(false)}>取消</Button>
                </>
              ) : (
                <Button variant="outline" className="cursor-pointer" onClick={startEdit}>
                  <Pencil size={14} className="mr-1.5" />
                  编辑
                </Button>
              )}
              <Button variant="ghost" className="cursor-pointer text-sand-500" onClick={() => { const a = asset; onClose(); if (a) onArchive?.(a) }}>
                <Archive size={14} className="mr-1.5" />
                归档
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
