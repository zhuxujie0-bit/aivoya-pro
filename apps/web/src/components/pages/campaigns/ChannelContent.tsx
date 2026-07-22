/**
 * 渠道内容区（campaigns.md §B2）：Tabs + A/B 版本列表 + 渠道原生预览。
 * Email / LinkedIn / WhatsApp 三渠道原生版式，变量 token 高亮，EvidenceChip 溯源。
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BadgeCheck, ChevronDown, Clock3, ImageIcon, ShieldCheck, Sparkles, ThumbsUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ChannelIcon, EvidenceChip, SectionCard } from '@/components/shared'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'
import { InlineBody } from './bits'
import {
  EMAIL_VERSIONS,
  LINKEDIN_VERSIONS,
  WHATSAPP_VERSIONS,
  type ContentVersion,
} from './data'

type OutboundChannel = Exclude<ChannelKey, 'landing'>

const CHANNEL_TABS: readonly { key: OutboundChannel; sent: string; versions: readonly ContentVersion[] }[] = [
  { key: 'email', sent: '已发 342', versions: EMAIL_VERSIONS },
  { key: 'linkedin', sent: '已发 186', versions: LINKEDIN_VERSIONS },
  { key: 'whatsapp', sent: '已发 64', versions: WHATSAPP_VERSIONS },
]

/* ============================== 版本卡 ============================== */

function VersionCard({
  version,
  selected,
  onSelect,
}: {
  version: ContentVersion
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'relative w-full cursor-pointer rounded-md border bg-white p-3.5 text-left transition-all duration-fast',
        selected
          ? 'border-pine-600/40 shadow-card'
          : 'border-sand-200 hover:border-sand-300 hover:bg-sand-50',
        version.leading && !selected && 'border-amber-500/50',
      )}
    >
      {selected && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-pine-600" />}
      <div className="flex items-center justify-between gap-2 pl-1.5">
        <span className="text-body-sm font-semibold text-sand-900">{version.label}</span>
        {version.leading ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-600">
            领先 +4.4pt
          </span>
        ) : (
          <span className="text-caption text-sand-500">{version.openRate}</span>
        )}
      </div>
      {version.subject && (
        <p className="mt-1 truncate pl-1.5 font-mono text-caption text-sand-600">{version.subject}</p>
      )}
      <p className="mt-1 pl-1.5 text-caption text-sand-500">{version.note}</p>
    </button>
  )
}

/* ============================== 渠道原生预览 ============================== */

function PreviewShell({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-md border border-sand-200">{children}</div>
}

function PreviewFooter({ tone }: { tone: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-sand-200 bg-sand-50 px-4 py-2.5">
      <EvidenceChip count={3} />
      <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-caption font-medium text-success">
        <ShieldCheck size={11} />
        守衡 Agent 已通过
      </span>
      <span className="ml-auto text-caption text-sand-500">{tone}</span>
    </div>
  )
}

function EmailPreview({ version }: { version: ContentVersion }) {
  return (
    <PreviewShell>
      <div className="space-y-1.5 border-b border-sand-200 bg-white px-4 py-3 text-caption">
        <p className="flex gap-2">
          <span className="w-14 shrink-0 text-sand-500">发件人</span>
          <span className="text-sand-800">张睿 · 宁波精成 <span className="font-mono text-sand-500">&lt;zhangrui@jingcheng-auto.com&gt;</span></span>
        </p>
        <p className="flex gap-2">
          <span className="w-14 shrink-0 text-sand-500">收件人</span>
          <span className="font-mono text-sand-800">stefan.wagner@bayern-sitz.de</span>
        </p>
        <p className="flex gap-2">
          <span className="w-14 shrink-0 text-sand-500">主题</span>
          <span className="font-medium text-sand-900">{version.subject}</span>
          {version.openRate && (
            <span className="ml-auto font-mono text-sand-500">打开率 {version.openRate}</span>
          )}
        </p>
      </div>
      <div className="bg-white px-4 py-4">
        <InlineBody paragraphs={version.body} />
      </div>
      <PreviewFooter tone={version.tone} />
    </PreviewShell>
  )
}

function LinkedInPreview({ version }: { version: ContentVersion }) {
  return (
    <PreviewShell>
      <div className="flex items-center gap-3 border-b border-sand-200 bg-white px-4 py-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-pine-800 text-body-sm font-semibold text-white">睿</span>
        <div className="min-w-0">
          <p className="text-body-sm font-semibold text-sand-900">Zhang Rui <span className="font-normal text-sand-500">· 1st</span></p>
          <p className="truncate text-caption text-sand-500">International Sales Director · Ningbo Jingcheng Auto Parts</p>
        </div>
        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-[#2B6C9C]/10 px-2 py-0.5 text-caption font-medium text-[#2B6C9C]">
          <ThumbsUp size={11} />
          {version.openRate}
        </span>
      </div>
      <div className="space-y-3 bg-white px-4 py-4">
        <div>
          <p className="mb-1.5 flex items-center justify-between text-caption text-sand-500">
            <span>邀请备注</span>
            <span className="font-mono">298 / 300</span>
          </p>
          <div className="rounded-md border border-[#2B6C9C]/20 bg-[#2B6C9C]/[0.04] p-3">
            <InlineBody paragraphs={version.body.slice(0, 1)} />
          </div>
        </div>
        {version.body.length > 1 && (
          <div>
            <p className="mb-1.5 text-caption text-sand-500">通过后首条消息</p>
            <div className="rounded-md rounded-tl-none bg-sand-100 p-3">
              <InlineBody paragraphs={version.body.slice(1)} />
            </div>
          </div>
        )}
      </div>
      <PreviewFooter tone={version.tone} />
    </PreviewShell>
  )
}

function WhatsAppPreview({ version }: { version: ContentVersion }) {
  return (
    <PreviewShell>
      <div className="flex items-center gap-2 border-b border-sand-200 bg-pine-800 px-4 py-2.5 text-white">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-pine-600 text-caption font-semibold">睿</span>
        <div className="text-caption leading-tight">
          <p className="font-medium">宁波精成 · Zhang Rui</p>
          <p className="flex items-center gap-1 text-pine-200">
            <BadgeCheck size={11} className="text-[#7BD3A2]" />
            商务账号已认证
          </p>
        </div>
        <span className="ml-auto font-mono text-[10px] text-pine-200">{version.openRate}</span>
      </div>
      <div className="space-y-2 bg-sand-100 px-4 py-4">
        <div className="max-w-[85%] rounded-lg rounded-tl-none bg-[#DCF5E7] p-3 shadow-card">
          <InlineBody paragraphs={version.body} className="[&_p]:text-sand-900" />
          <div className="mt-2 flex items-center gap-2 rounded-md border border-[#3D9A63]/25 bg-white/70 px-2 py-1.5">
            <img src="./product-gear.png" alt="精冲齿板产品图" className="h-8 w-8 rounded object-cover" />
            <span className="flex items-center gap-1 text-caption text-sand-700">
              <ImageIcon size={11} className="text-[#3D9A63]" />
              精冲齿板-产品图.jpg
            </span>
          </div>
          <p className="mt-1 text-right font-mono text-[10px] text-sand-500">09:02 ✓✓ 已读</p>
        </div>
      </div>
      <PreviewFooter tone={version.tone} />
    </PreviewShell>
  )
}

/* ============================== 主区块 ============================== */

export function ChannelContent({ onToast }: { onToast: (msg: string) => void }) {
  const [tab, setTab] = useState<OutboundChannel>('email')
  const [selected, setSelected] = useState<Record<OutboundChannel, string>>({
    email: 'a',
    linkedin: 'a',
    whatsapp: 'a',
  })

  const current = CHANNEL_TABS.find((t) => t.key === tab)!
  const currentVersion = current.versions.find((v) => v.id === selected[tab]) ?? current.versions[0]

  return (
    <SectionCard
      title="渠道内容 · A/B 测试"
      description="AI 生成 · 可溯源 · 守衡 Agent 合规校验通过 · 人工授权后外发"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="cursor-pointer">
              A/B 测试剩余 2 天
              <ChevronDown size={14} className="ml-1.5 text-sand-400" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem className="cursor-pointer" onClick={() => onToast('已采用领先版本 · 剩余流量将全部使用版本 A')}>
              立即采用领先版本
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onClick={() => onToast('A/B 测试已延长 3 天')}>
              延长测试 3 天
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Tabs value={tab} onValueChange={(v) => setTab(v as OutboundChannel)}>
        <TabsList className="h-auto w-full justify-start gap-1 rounded-none border-b border-sand-200 bg-transparent p-0">
          {CHANNEL_TABS.map((t) => (
            <TabsTrigger
              key={t.key}
              value={t.key}
              className={cn(
                'relative cursor-pointer rounded-none border-b-2 border-transparent px-3 pb-2.5 pt-1 text-body-sm text-sand-600',
                'data-[state=active]:border-amber-500 data-[state=active]:bg-transparent data-[state=active]:text-pine-800 data-[state=active]:shadow-none',
              )}
            >
              <ChannelIcon channel={t.key} size={14} className="mr-1.5" />
              {CHANNEL_MAP[t.key].label}
              <span className="ml-1.5 rounded bg-sand-100 px-1.5 py-0.5 font-mono text-[10px] text-sand-500">{t.sent}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {CHANNEL_TABS.map((t) => (
          <TabsContent key={t.key} value={t.key} className="mt-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* 左：版本列表 */}
              <div className="space-y-2.5">
                {t.versions.map((v) => (
                  <VersionCard
                    key={v.id}
                    version={v}
                    selected={selected[t.key] === v.id}
                    onSelect={() => setSelected((s) => ({ ...s, [t.key]: v.id }))}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => onToast('执笔 Agent 正在基于领先版本生成新变体…')}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-sand-300 bg-sand-50/60 px-3 py-3.5 text-body-sm text-sand-500 transition-colors duration-fast hover:border-pine-400 hover:text-pine-700"
                >
                  <Sparkles size={14} />
                  AI 生成新变体
                </button>
                <p className="flex items-center gap-1.5 px-1 text-caption text-sand-500">
                  <Clock3 size={12} />
                  变体按 50/50 流量切分，测试结束后自动采用领先版本
                </p>
              </div>

              {/* 右：选中版本预览 */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${t.key}-${selected[t.key]}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.2 }}
                >
                  {t.key === 'email' && <EmailPreview version={currentVersion} />}
                  {t.key === 'linkedin' && <LinkedInPreview version={currentVersion} />}
                  {t.key === 'whatsapp' && <WhatsAppPreview version={currentVersion} />}
                </motion.div>
              </AnimatePresence>
            </div>
          </TabsContent>
        ))}
      </Tabs>
    </SectionCard>
  )
}
