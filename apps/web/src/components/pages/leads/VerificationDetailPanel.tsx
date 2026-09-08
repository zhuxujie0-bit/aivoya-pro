import { Check, MailCheck, Phone, Ship, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { motion } from 'framer-motion'
import type { VerificationStatus } from '@/data/mock'
import { cn } from '@/lib/utils'
import { getLeadPresentation, type Lead, type LocalizedLeadText } from './leads-data'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

const RISK_LABEL_KEYS: Record<NonNullable<Lead['email']>['risk'], TranslationKey> = {
  [originalText('低')]: 'leads.riskLow',
  [originalText('中')]: 'leads.riskMedium',
  [originalText('高')]: 'leads.riskHigh',
}

/* 状态徽标 */
function StatusPill({ status }: { status: VerificationStatus }) {
  const { t } = useLanguage()
  return (
    <span
      className={cn(
        'ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
        status === 'pass' && 'bg-success-bg text-success',
        status === 'pending' && 'bg-sand-100 text-sand-500',
        status === 'fail' && 'bg-danger-bg text-danger',
      )}
    >
      {status === 'pass' ? <Check size={11} strokeWidth={3} /> : status === 'fail' ? <X size={11} strokeWidth={3} /> : null}
      {t(status === 'pass' ? 'leads.passed' : status === 'fail' ? 'leads.failed' : 'leads.pendingVerification')}
    </span>
  )
}

function ColumnHead({ icon: Icon, title, status }: { icon: LucideIcon; title: string; status: VerificationStatus }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <span
        className={cn(
          'flex h-6 w-6 items-center justify-center rounded-full',
          status === 'pass' && 'bg-success text-white',
          status === 'pending' && 'bg-sand-200 text-sand-500',
          status === 'fail' && 'bg-danger text-white',
        )}
      >
        <Icon size={13} />
      </span>
      <span className="text-body-sm font-semibold text-sand-900">{title}</span>
      <StatusPill status={status} />
    </div>
  )
}

function KV({ k, v, mono = false, tone }: { k: string; v: string; mono?: boolean; tone?: 'success' | 'danger' | 'warning' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-caption">
      <span className="shrink-0 text-sand-500">{k}</span>
      <span
        className={cn(
          'text-right text-sand-800',
          mono && 'font-mono',
          tone === 'success' && 'font-medium text-success',
          tone === 'danger' && 'font-medium text-danger',
          tone === 'warning' && 'font-medium text-warning',
        )}
      >
        {v}
      </span>
    </div>
  )
}

function PendingHint({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-dashed border-sand-300 bg-white px-3 py-2.5 text-caption text-sand-500">
      {text}
    </div>
  )
}

/** 刚完成验证但明细尚未回传（如 CSV 导入线索验证通过） */
function SyncHint() {
  const { t } = useLanguage()
  return (
    <div className="rounded-md border border-success/20 bg-success-bg px-3 py-2.5 text-caption text-success">
      {t('leads.verificationDetailsSyncing')}
    </div>
  )
}

interface VerificationDetailPanelProps {
  lead: Lead
  onReverify?: (lead: Lead) => void
  onManualReview?: (lead: Lead) => void
}

/** 行展开：三级验证详情（leads.md §5，sand-50 底三栏） */
export function VerificationDetailPanel({ lead, onReverify, onManualReview }: VerificationDetailPanelProps) {
  const { t } = useLanguage()
  const [phoneSt, emailSt, customsSt] = lead.verification
  const hasFail = lead.verification.includes('fail')
  const presentation = getLeadPresentation(lead)

  const cols = [
    {
      key: 'phone',
      node: (
        <div className="rounded-lg border border-sand-200 bg-white p-3.5">
          <ColumnHead icon={Phone} title={t('leads.phoneVerification')} status={phoneSt} />
          {phoneSt === 'pass' && !lead.phone ? (
            <SyncHint />
          ) : lead.phone ? (
            <div className="flex flex-col gap-1.5">
              <p className="font-mono text-body-sm text-sand-900">{lead.phone.number}</p>
              <KV k={t('leads.status')} v={displayLeadText(lead.phone.status, presentation?.phone?.status, t)} tone={lead.phone.status === originalText('活跃') ? 'success' : undefined} />
              <KV k={t('leads.region')} v={lead.phone.region} />
              <KV k={t('leads.type')} v={displayLeadText(lead.phone.lineType, presentation?.phone?.lineType, t)} />
              <p className="mt-1 font-mono text-[11px] text-sand-400">{t('leads.verifiedOn', { date: displayLeadText(lead.phone.verifiedAt, presentation?.phone?.verifiedAt, t) })}</p>
            </div>
          ) : (
            <PendingHint text={t('leads.phonePendingHint')} />
          )}
        </div>
      ),
    },
    {
      key: 'email',
      node: (
        <div className="rounded-lg border border-sand-200 bg-white p-3.5">
          <ColumnHead icon={MailCheck} title={t('leads.emailVerification')} status={emailSt} />
          {emailSt === 'pass' && !lead.email ? (
            <SyncHint />
          ) : lead.email ? (
            <div className="flex flex-col gap-1.5">
              <p className="truncate font-mono text-body-sm text-sand-900">{lead.email.address}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption">
                <span className={lead.email.format ? 'text-success' : 'text-danger'}>{t('leads.format')} {lead.email.format ? '✓' : '✗'}</span>
                <span className={lead.email.mx ? 'text-success' : 'text-danger'}>{t('leads.domainMx')} {lead.email.mx ? '✓' : '✗'}</span>
                <span className={lead.email.smtp ? 'text-success' : 'text-danger'}>{t('leads.smtpReachable')} {lead.email.smtp ? '✓' : '✗'}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-caption text-sand-500">{t('leads.riskRating')}</span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-medium',
                    lead.email.risk === originalText('低') && 'bg-success-bg text-success',
                    lead.email.risk === originalText('中') && 'bg-warning-bg text-warning',
                    lead.email.risk === originalText('高') && 'bg-danger-bg text-danger',
                  )}
                >
                  {Object.hasOwn(RISK_LABEL_KEYS, lead.email.risk) ? t(RISK_LABEL_KEYS[lead.email.risk]) : lead.email.risk}
                </span>
                <span className="text-caption text-sand-500">
                  {t(lead.email.disposable ? 'leads.disposableEmail' : 'leads.nonDisposableEmail')}
                </span>
              </div>
            </div>
          ) : (
            <PendingHint text={t('leads.emailPendingHint')} />
          )}
        </div>
      ),
    },
    {
      key: 'customs',
      node: (
        <div className="rounded-lg border border-sand-200 bg-white p-3.5">
          <ColumnHead icon={Ship} title={t('leads.reverseCustomsVerification')} status={customsSt} />
          {customsSt === 'fail' && lead.customs ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption text-danger">{displayLeadText(lead.customs.failReason ?? '', presentation?.customsFailReason, t)}</p>
              <button
                type="button"
                onClick={() => onManualReview?.(lead)}
                className="w-fit cursor-pointer text-caption font-medium text-pine-700 hover:underline"
              >
                {t('leads.manualReview')}
              </button>
            </div>
          ) : lead.customs?.ok ? (
            <div className="flex flex-col gap-1.5">
              <KV k={t('leads.chinaImportsLast24Months')} v={t(lead.customs.shipments === 1 ? 'leads.oneShipment' : 'leads.shipmentCount', { count: lead.customs.shipments ?? 'undefined' })} mono />
              <KV k={t('leads.mainCategory')} v={t('leads.hsCategoryValue', { code: lead.customs.hsCode ?? 'undefined', description: lead.customs.hsDesc ?? 'undefined' })} />
              <KV k={t('leads.existingChineseSuppliers')} v={displayLeadText(lead.customs.suppliers ?? '—', presentation?.customsSuppliers, t)} />
              <KV k={t('leads.latestArrival')} v={lead.customs.lastArrival ?? '—'} mono />
            </div>
          ) : customsSt === 'pass' ? (
            <SyncHint />
          ) : (
            <PendingHint text={t('leads.customsPendingHint')} />
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="px-4 py-4">
      <div className="grid gap-3 lg:grid-cols-3">
        {cols.map((col, i) => (
          <motion.div
            key={col.key}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: i * 0.08, ease: [0.16, 1, 0.3, 1] }}
          >
            {col.node}
          </motion.div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <p className="text-caption text-sand-500">
          {t('leads.verificationByShouheng')} <span className="font-mono">{lead.nextReview}</span>
        </p>
        {!hasFail && (
          <button
            type="button"
            onClick={() => onReverify?.(lead)}
            className="cursor-pointer text-caption font-medium text-pine-700 hover:underline"
          >
            {t('leads.reverify')}
          </button>
        )}
      </div>
    </div>
  )
}

function displayLeadText(raw: string, descriptor: LocalizedLeadText | undefined, t: ReturnType<typeof useLanguage>['t']): string {
  return descriptor ? t(descriptor.key, descriptor.vars) : raw
}
