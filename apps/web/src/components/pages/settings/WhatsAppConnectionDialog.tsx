import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, MessageCircle } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  connectWhatsAppAccount,
  createWhatsAppAccount,
  deleteWhatsAppAccount,
  getWhatsAppAccountStatus,
  listWhatsAppAccounts,
  reconnectWhatsAppAccount,
  stopWhatsAppAccount,
  type PublicWhatsAppAccount,
  type WhatsAppConnectionStatus,
} from '@/lib/whatsapp/client'
import { cn } from '@/lib/utils'

interface WhatsAppConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAccountsChange?: (accounts: PublicWhatsAppAccount[]) => void
}

const STATUS_LABELS: Record<string, string> = {
  disconnected: '未连接', connecting: '连接中', connected: '已连接', reconnecting: '重新连接中',
  'action-required': '需要操作', stopped: '已断开', deleting: '正在删除', error: '连接异常',
}

export function WhatsAppConnectionDialog({ open, onOpenChange, onAccountsChange }: WhatsAppConnectionDialogProps) {
  const [accounts, setAccounts] = useState<PublicWhatsAppAccount[]>([])
  const [statuses, setStatuses] = useState<Record<string, WhatsAppConnectionStatus>>({})
  const [loading, setLoading] = useState(false)
  const [action, setAction] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PublicWhatsAppAccount | null>(null)
  const [localCooldowns, setLocalCooldowns] = useState<Record<string, string>>({})
  const [cooldownClock, setCooldownClock] = useState(0)
  const activeActionRef = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    const result = await listWhatsAppAccounts()
    setLoading(false)
    if (!result.ok || !result.accounts) {
      toast.error('无法读取 WhatsApp 账号', { description: result.error?.message ?? '请稍后重试。' })
      return
    }
    setAccounts(result.accounts)
    onAccountsChange?.(result.accounts)
    const entries = await Promise.all(result.accounts.map(async (account) => {
      const status = await getWhatsAppAccountStatus(account.id)
      return status.ok && status.status ? [account.id, status.status] as const : null
    }))
    setStatuses(Object.fromEntries(entries.filter((entry): entry is readonly [string, WhatsAppConnectionStatus] => entry !== null)))
  }, [onAccountsChange])

  useEffect(() => {
    if (!open) return
    void Promise.resolve().then(refresh)
    const interval = window.setInterval(() => void refresh(), 5_000)
    return () => window.clearInterval(interval)
  }, [open, refresh])

  useEffect(() => {
    if (!open) return
    const now = Date.now()
    const nextDeadline = [
      ...accounts.map((account) => account.reconnectAllowedAt),
      ...Object.values(statuses).map((status) => status.reconnectAllowedAt),
      ...accounts.map((account) => localCooldowns[account.id]),
    ].reduce<number | null>((next, value) => {
      const deadline = timestampMs(value)
      return deadline !== null && deadline > now && (next === null || deadline < next)
        ? deadline
        : next
    }, null)
    if (nextDeadline === null) return
    const timeout = window.setTimeout(() => setCooldownClock((current) => current + 1), nextDeadline - now)
    return () => window.clearTimeout(timeout)
  }, [accounts, cooldownClock, localCooldowns, open, statuses])

  const runAction = async (account: PublicWhatsAppAccount, kind: 'connect' | 'reconnect' | 'stop' | 'delete') => {
    const key = `${account.id}:${kind}`
    if (activeActionRef.current) return
    activeActionRef.current = key
    setAction(key)
    try {
      const result = kind === 'connect'
        ? await connectWhatsAppAccount(account.id)
        : kind === 'reconnect'
          ? await reconnectWhatsAppAccount(account.id)
          : kind === 'stop'
            ? await stopWhatsAppAccount(account.id)
            : await deleteWhatsAppAccount(account.id)
      if (!result.ok) {
        if (result.error?.code === 'authentication_cooldown' && result.error.reconnectAllowedAt) {
          const reconnectAllowedAt = result.error.reconnectAllowedAt
          setLocalCooldowns((current) => ({
            ...current,
            [account.id]: latestTimestamp(current[account.id], reconnectAllowedAt) ?? reconnectAllowedAt,
          }))
        }
        toast.error('WhatsApp 操作未完成', { description: result.error?.message ?? '请稍后重试。' })
        return
      }
      toast.success(kind === 'delete' ? 'WhatsApp 账号删除已提交' : 'WhatsApp 操作已提交')
      await refresh()
    } finally {
      if (activeActionRef.current === key) {
        activeActionRef.current = null
        setAction(null)
      }
    }
  }

  const createAndConnect = async () => {
    const key = 'create'
    if (activeActionRef.current) return
    activeActionRef.current = key
    setAction('create')
    try {
      const created = await createWhatsAppAccount({ displayName: 'WhatsApp 商务账号' })
      if (!created.ok || !created.account) {
        toast.error('无法创建 WhatsApp 账号', { description: created.error?.message ?? '请稍后重试。' })
        return
      }
      const connected = await connectWhatsAppAccount(created.account.id)
      if (!connected.ok) toast.error('账号已创建，但连接未启动', { description: connected.error?.message ?? '请在列表中重试连接。' })
      else toast.success('WhatsApp 连接已启动')
      await refresh()
    } finally {
      if (activeActionRef.current === key) {
        activeActionRef.current = null
        setAction(null)
      }
    }
  }

  const actionInFlight = action !== null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><MessageCircle size={18} className="text-success" />连接 WhatsApp 商务账号</DialogTitle>
          <DialogDescription>扫码或输入配对码完成连接；账号与状态会自动刷新。</DialogDescription>
        </DialogHeader>

        <div className="max-h-[55vh] space-y-3 overflow-y-auto py-1">
          {loading && accounts.length === 0 ? <p className="flex items-center gap-2 text-body-sm text-sand-500"><Loader2 size={14} className="animate-spin" />正在读取账号…</p> : null}
          {accounts.map((account) => {
            const status = statuses[account.id]
            const code = status?.connectionCode
            const reconnectAllowedAt = latestTimestamp(
              account.reconnectAllowedAt,
              status?.reconnectAllowedAt,
              localCooldowns[account.id],
            )
            const connectionCoolingDown = isFutureTimestamp(reconnectAllowedAt)
            return (
              <div key={account.id} className="rounded-lg border border-sand-200 bg-sand-50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-body-sm font-semibold text-sand-900">{account.displayName || 'WhatsApp 商务账号'}</p>
                    <p className="mt-0.5 text-caption text-sand-600">{status?.phoneNumber ?? account.phoneNumber ?? '尚未绑定手机号'} · 今日 {account.sentToday}/{account.dailyLimit}</p>
                  </div>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-caption font-medium', status?.status === 'connected' ? 'bg-success-bg text-success' : 'bg-sand-100 text-sand-500')}>
                    {STATUS_LABELS[status?.status ?? account.status] ?? account.status}
                  </span>
                </div>
                {status?.error && <p className="mt-2 text-caption text-danger">{status.error}</p>}
                {code?.type === 'qr' && <QrDisplay value={code.value} />}
                {code?.type === 'pairing-code' && <p className="mt-3 rounded-md border border-sand-200 bg-white px-3 py-2 text-body-sm text-sand-700">配对码：<code className="font-mono font-semibold">{code.value}</code></p>}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {status?.status === 'connected' ? <>
                    <ActionButton busy={action === `${account.id}:reconnect`} disabled={actionInFlight || connectionCoolingDown} onClick={() => void runAction(account, 'reconnect')}>重新连接</ActionButton>
                    <ActionButton busy={action === `${account.id}:stop`} disabled={actionInFlight} onClick={() => void runAction(account, 'stop')}>断开连接</ActionButton>
                  </> : <ActionButton busy={action === `${account.id}:connect`} disabled={actionInFlight || connectionCoolingDown} onClick={() => void runAction(account, 'connect')}>连接</ActionButton>}
                  <Button size="sm" variant="ghost" disabled={actionInFlight} onClick={() => setDeleteTarget(account)} className="text-danger hover:text-danger">删除账号</Button>
                </div>
              </div>
            )
          })}
          {!loading && accounts.length === 0 && <p className="text-body-sm text-sand-500">尚未连接 WhatsApp 商务账号。</p>}
        </div>

        <DialogFooter>
          <Button variant="ghost" className="text-sand-600" onClick={() => onOpenChange(false)}>关闭</Button>
          <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={action !== null} onClick={() => void createAndConnect()}>
            {action === 'create' && <Loader2 size={14} className="animate-spin" />}添加账号并连接
          </Button>
        </DialogFooter>
      </DialogContent>
      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent className="rounded-xl sm:max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>删除 WhatsApp 账号？</AlertDialogTitle>
            <AlertDialogDescription>删除后将停止此账号的连接。该操作需在下一步确认。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction className="bg-danger text-white hover:bg-danger/90" onClick={() => {
              if (deleteTarget) void runAction(deleteTarget, 'delete')
            }}>确认删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}

function isFutureTimestamp(value: string | null | undefined): boolean {
  const deadline = timestampMs(value)
  return deadline !== null && deadline > Date.now()
}

function latestTimestamp(...values: Array<string | null | undefined>): string | null {
  let latest: { value: string; deadline: number } | null = null
  for (const value of values) {
    const deadline = timestampMs(value)
    if (value && deadline !== null && (!latest || deadline > latest.deadline)) latest = { value, deadline }
  }
  return latest?.value ?? null
}

function timestampMs(value: string | null | undefined): number | null {
  const parsed = value ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

function ActionButton({ busy, disabled, children, onClick }: { busy: boolean; disabled: boolean; children: string; onClick: () => void }) {
  return <Button size="sm" variant="outline" disabled={disabled} onClick={onClick}>{busy && <Loader2 size={14} className="animate-spin" />}{children}</Button>
}

function QrDisplay({ value }: { value: string }) {
  if (value.startsWith('data:image/')) return <img src={value} alt="WhatsApp 登录二维码" className="mt-3 h-40 w-40 rounded-md border border-sand-200 bg-white p-2" />
  return <div className="mt-3 inline-flex rounded-md border border-sand-200 bg-white p-2" aria-label="WhatsApp 登录二维码"><QRCodeSVG value={value} size={144} level="M" /></div>
}
