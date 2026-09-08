/**
 * 活动卡片（campaigns.md §A2：左右 7:5，状态徽章 + 渠道组 + 进度 + 4 迷你指标 + 迷你甘特）。
 */
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { Eye, MoreHorizontal, Pause, ShieldCheck, TrendingUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import { CampaignStatusBadge, ChannelTrio, MiniGantt } from './bits'
import type { CampaignItem } from './data'
import { useLanguage } from '@/i18n/LanguageProvider'

interface CampaignCardProps {
  campaign: CampaignItem
  index: number
  onToast: (msg: string) => void
}

export function CampaignCard({ campaign, index, onToast }: CampaignCardProps) {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const pct = campaign.total > 0 ? Math.round((campaign.reached / campaign.total) * 100) : 0
  const isReview = campaign.status === 'review'
  const reviewCount = campaign.reviewCount ?? 0

  const goDetail = () => navigate(`/campaigns/${campaign.id}`)

  return (
    <motion.article
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 + index * 0.08, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      onClick={goDetail}
      className={cn(
        'group relative cursor-pointer rounded-lg border border-sand-200 bg-white p-5 shadow-card',
        'transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised',
      )}
    >
      {/* 右缘 hover 操作 */}
      <div
        className="absolute right-4 top-4 z-10 flex items-center gap-1 rounded-full bg-white/95 px-1 shadow-card backdrop-blur-sm opacity-0 transition-opacity duration-fast group-hover:opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        <Button variant="ghost" size="icon" className="h-8 w-8 text-sand-500 hover:text-pine-700" title={t('campaigns.viewDetails')} onClick={goDetail}>
          <Eye size={15} />
        </Button>
        {!isReview && campaign.status !== 'done' && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-sand-500 hover:text-pine-700"
            title={t('campaigns.pauseCampaign')}
            onClick={() => onToast(t('campaigns.pausedToast', { name: campaign.name }))}
          >
            <Pause size={15} />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-sand-500 hover:text-pine-700" title={t('campaigns.more')}>
              <MoreHorizontal size={15} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem className="cursor-pointer" onClick={goDetail}>{t('campaigns.viewDetails')}</DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onClick={() => onToast(t('campaigns.copiedCampaignToast'))}>{t('campaigns.copyCampaign')}</DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onClick={() => onToast(t('campaigns.exportedReportToast'))}>{t('campaigns.exportReport')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 左侧 7：名称 / 渠道 / 进度 */}
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2.5 pr-16">
            <CampaignStatusBadge status={campaign.status} label={campaign.statusLabel} />
            <h3 className="text-h3 text-sand-900">{campaign.name}</h3>
            {campaign.roi && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-caption font-semibold text-success">
                <TrendingUp size={11} />
                {campaign.roi}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-caption text-sand-600">{campaign.meta}</p>

          <div className="mt-4 flex items-center gap-3">
            <ChannelTrio enabled={campaign.channels} />
            {isReview && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-600">
                <ShieldCheck size={11} />
                {reviewCount > 0 ? t('cx-campaigns.pendingContentReview', { count: reviewCount }) : t('cx-campaigns.approvedAwaitingStart')}
              </span>
            )}
          </div>

          <div className="mt-4">
            <div className="flex items-center justify-between text-caption">
              <span className="text-sand-600">
                {t('campaigns.reached')} <span className="font-mono text-sand-800">{fmtNum(campaign.reached)}</span>
                <span className="text-sand-400"> / {fmtNum(campaign.total)}</span>
              </span>
              <span className="font-mono text-sand-700">{pct}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sand-200">
              <motion.div
                className={cn('h-full rounded-full', isReview ? 'bg-amber-500' : 'bg-pine-600')}
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ delay: 0.3 + index * 0.08, duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
              />
            </div>
            {isReview && (
              <div className="mt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 cursor-pointer text-amber-600 hover:bg-amber-50 hover:text-amber-600"
                  onClick={(e) => {
                    e.stopPropagation()
                    navigate(reviewCount > 0 ? '/agents' : `/campaigns/${campaign.id}`)
                  }}
                >
                  <ShieldCheck size={14} className="mr-1.5" />
                  {t(reviewCount > 0 ? 'campaigns.goReview' : 'cx-campaigns.goStart')}
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* 右侧 5：4 格迷你指标 + 迷你甘特 */}
        <div className="border-sand-200 lg:col-span-5 lg:border-l lg:pl-5">
          {isReview ? (
            <div className="flex h-full min-h-[96px] flex-col items-start justify-center rounded-md bg-amber-50 px-4 py-3">
              <p className="text-body-sm font-medium text-amber-600">{t(reviewCount > 0 ? 'cx-campaigns.awaitingHumanReview' : 'cx-campaigns.approvedAwaitingExplicitStart')}</p>
              <p className="mt-1 text-caption text-sand-600">
                {reviewCount > 0 ? t('cx-campaigns.firstTouchPending', { count: reviewCount }) : t('cx-campaigns.openDetailSchedulesSend')}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {[
                { label: t('campaigns.openRate'), value: campaign.metrics.open },
                { label: t('campaigns.replyRate'), value: campaign.metrics.reply },
                { label: t('campaigns.inquiries'), value: campaign.metrics.inquiry !== undefined ? fmtNum(campaign.metrics.inquiry) : undefined },
                { label: t('campaigns.bounceRate'), value: campaign.metrics.bounce },
              ].map((m) => (
                <div key={m.label}>
                  <p className="font-mono text-[15px] font-medium leading-5 text-sand-900">{m.value ?? '—'}</p>
                  <p className="mt-0.5 text-caption text-sand-500">{m.label}</p>
                </div>
              ))}
            </div>
          )}
          <MiniGantt steps={campaign.rhythm} className="mt-4" />
        </div>
      </div>
    </motion.article>
  )
}
