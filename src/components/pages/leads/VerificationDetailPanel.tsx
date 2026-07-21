import { Check, MailCheck, Phone, Ship, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { motion } from 'framer-motion'
import type { VerificationStatus } from '@/data/mock'
import { cn } from '@/lib/utils'
import type { Lead } from './leads-data'

/* 状态徽标 */
function StatusPill({ status }: { status: VerificationStatus }) {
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
      {status === 'pass' ? '通过' : status === 'fail' ? '失败' : '待验证'}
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
  return (
    <div className="rounded-md border border-success/20 bg-success-bg px-3 py-2.5 text-caption text-success">
      验证已通过 · 明细数据同步中（约 5 分钟）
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
  const [phoneSt, emailSt, customsSt] = lead.verification
  const hasFail = lead.verification.includes('fail')

  const cols = [
    {
      key: 'phone',
      node: (
        <div className="rounded-lg border border-sand-200 bg-white p-3.5">
          <ColumnHead icon={Phone} title="电话核验" status={phoneSt} />
          {phoneSt === 'pass' && !lead.phone ? (
            <SyncHint />
          ) : lead.phone ? (
            <div className="flex flex-col gap-1.5">
              <p className="font-mono text-body-sm text-sand-900">{lead.phone.number}</p>
              <KV k="状态" v={lead.phone.status} tone={lead.phone.status === '活跃' ? 'success' : undefined} />
              <KV k="归属" v={lead.phone.region} />
              <KV k="类型" v={lead.phone.lineType} />
              <p className="mt-1 font-mono text-[11px] text-sand-400">核验于 {lead.phone.verifiedAt}</p>
            </div>
          ) : (
            <PendingHint text="待验证 · 将在下轮验证覆盖海外号码状态、归属地与活跃度" />
          )}
        </div>
      ),
    },
    {
      key: 'email',
      node: (
        <div className="rounded-lg border border-sand-200 bg-white p-3.5">
          <ColumnHead icon={MailCheck} title="邮箱核验" status={emailSt} />
          {emailSt === 'pass' && !lead.email ? (
            <SyncHint />
          ) : lead.email ? (
            <div className="flex flex-col gap-1.5">
              <p className="truncate font-mono text-body-sm text-sand-900">{lead.email.address}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption">
                <span className={lead.email.format ? 'text-success' : 'text-danger'}>格式 {lead.email.format ? '✓' : '✗'}</span>
                <span className={lead.email.mx ? 'text-success' : 'text-danger'}>域名 MX {lead.email.mx ? '✓' : '✗'}</span>
                <span className={lead.email.smtp ? 'text-success' : 'text-danger'}>SMTP 可达 {lead.email.smtp ? '✓' : '✗'}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-caption text-sand-500">风险评级</span>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-medium',
                    lead.email.risk === '低' && 'bg-success-bg text-success',
                    lead.email.risk === '中' && 'bg-warning-bg text-warning',
                    lead.email.risk === '高' && 'bg-danger-bg text-danger',
                  )}
                >
                  {lead.email.risk}
                </span>
                <span className="text-caption text-sand-500">
                  {lead.email.disposable ? '一次性邮箱' : '非一次性邮箱'}
                </span>
              </div>
            </div>
          ) : (
            <PendingHint text="待验证 · 将执行格式 / 域名 / 可达性 / 风险评级四重检查" />
          )}
        </div>
      ),
    },
    {
      key: 'customs',
      node: (
        <div className="rounded-lg border border-sand-200 bg-white p-3.5">
          <ColumnHead icon={Ship} title="反向海关核验" status={customsSt} />
          {customsSt === 'fail' && lead.customs ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption text-danger">{lead.customs.failReason}</p>
              <button
                type="button"
                onClick={() => onManualReview?.(lead)}
                className="w-fit cursor-pointer text-caption font-medium text-pine-700 hover:underline"
              >
                人工复核 →
              </button>
            </div>
          ) : lead.customs?.ok ? (
            <div className="flex flex-col gap-1.5">
              <KV k="近 24 个月中国进口" v={`${lead.customs.shipments} 票`} mono />
              <KV k="主要品类" v={`${lead.customs.hsCode}（${lead.customs.hsDesc}）`} />
              <KV k="现有中国供应商" v={lead.customs.suppliers ?? '—'} />
              <KV k="最近到港" v={lead.customs.lastArrival ?? '—'} mono />
            </div>
          ) : customsSt === 'pass' ? (
            <SyncHint />
          ) : (
            <PendingHint text="待验证 · 将比对中国供应商关系与历史采购记录" />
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
          验证由 守衡 Agent 执行 · 下次自动复核 <span className="font-mono">{lead.nextReview}</span>
        </p>
        {!hasFail && (
          <button
            type="button"
            onClick={() => onReverify?.(lead)}
            className="cursor-pointer text-caption font-medium text-pine-700 hover:underline"
          >
            重新验证
          </button>
        )}
      </div>
    </div>
  )
}
