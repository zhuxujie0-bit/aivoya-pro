import { useState } from 'react'
import { updateCampaignPacing, type CampaignDto } from '@/lib/campaigns/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { Button } from '@/components/ui/button'

export function CampaignPacingSettings({ campaign, onSaved }: { campaign: CampaignDto; onSaved: (campaign: CampaignDto) => void }) {
  const { t } = useLanguage()
  const [dailyLimit, setDailyLimit] = useState(campaign.dailyLimit ?? 30)
  const [interval, setInterval] = useState(campaign.minDelayMinutes ?? 3)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<'saved' | 'failed' | null>(null)
  const timezone = campaign.timezone ?? 'Asia/Shanghai'
  const disabled = saving || campaign.status === 'done'
  async function save() {
    setSaving(true); setFeedback(null)
    const result = await updateCampaignPacing(campaign.id, { dailyLimit, minDelayMinutes: interval, timezone })
    setSaving(false)
    if (result.ok && result.campaign) { onSaved(result.campaign); setFeedback('saved') } else setFeedback('failed')
  }
  const options = [...new Set([1, 3, 5, 6, 10, 15, 30, 60, interval])].sort((a, b) => a - b)
  return <div className="mb-5 rounded-md border border-sand-200 bg-sand-50/50 p-4">
    <div className="flex flex-wrap items-end gap-4">
      <label className="grid gap-1.5 text-body-sm text-sand-900" htmlFor="campaign-daily-limit">
        {t('campaigns.dailySendLimit')}
        <input id="campaign-daily-limit" type="number" min={1} max={10000} value={dailyLimit} disabled={disabled}
          onChange={event => { setDailyLimit(Number(event.target.value)); setFeedback(null) }}
          className="h-9 w-28 rounded-md border border-sand-300 bg-white px-3" />
      </label>
      <label className="grid gap-1.5 text-body-sm text-sand-900" htmlFor="campaign-send-interval">
        {t('campaigns.minimumSendInterval')}
        <select id="campaign-send-interval" value={interval} disabled={disabled}
          onChange={event => { setInterval(Number(event.target.value)); setFeedback(null) }}
          className="h-9 w-36 rounded-md border border-sand-300 bg-white px-3">
          {options.map(value => <option key={value} value={value}>{t('campaigns.intervalMinutes', { count: value })}</option>)}
        </select>
      </label>
      <Button size="sm" disabled={disabled || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 10000} onClick={save}>{t('campaigns.savePacing')}</Button>
    </div>
    <p className="mt-3 text-caption text-sand-500">{t('campaigns.pacingMailboxNote', { timezone })}</p>
    {feedback && <p role={feedback === 'saved' ? 'status' : 'alert'} className="mt-2 text-caption">{t(feedback === 'saved' ? 'campaigns.pacingSaved' : 'campaigns.pacingSaveFailed')}</p>}
  </div>
}
