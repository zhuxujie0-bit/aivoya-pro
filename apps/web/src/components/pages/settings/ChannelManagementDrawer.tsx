import { AlertTriangle, CheckCircle2, Loader2, Plus, RefreshCw } from 'lucide-react'
import type { MemberView } from '@aivoya/contracts/auth/members'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'

/**
 * A normalized row for one connected channel account, produced by each channel card from its own
 * account shape (WhatsApp / email / LinkedIn). Keeps this drawer channel-agnostic so all three
 * reuse it.
 */
export interface ChannelConnectionRow {
  id: string
  /** null = the account predates owner tracking (shown as “未分配”). */
  ownerUserId: string | null
  /** The human identifier for the account — email address, phone number, etc. */
  label: string
  statusLabel: string
  usage?: string
  needsReconnect: boolean
  isSelf: boolean
  /** Wired for accounts that need reconnection; opens/triggers the channel's reconnect flow. */
  onReconnect?: () => void
  reconnecting?: boolean
}

interface ChannelManagementDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** True → admin roster of every member's account; false → the current user's own only. */
  isAdmin: boolean
  rows: ChannelConnectionRow[]
  /** Members for owner-name lookup (admin only); null when not loaded / not admin. */
  members: MemberView[] | null
  loading?: boolean
  onConnect: () => void
  connectLabel: string
}

/**
 * Slide-over panel listing channel connections. Admins see every member's account with the owner's
 * name + reconnection state; regular members see only their own (the server already scopes the list).
 */
export function ChannelManagementDrawer({
  open,
  onOpenChange,
  title,
  isAdmin,
  rows,
  members,
  loading = false,
  onConnect,
  connectLabel,
}: ChannelManagementDrawerProps) {
  const { t } = useLanguage()

  const ownerName = (row: ChannelConnectionRow): string => {
    if (row.isSelf) return t('settings.channelRoster.you')
    if (!row.ownerUserId) return t('settings.channelRoster.unassigned')
    const member = members?.find((m) => m.userId === row.ownerUserId)
    return member ? member.displayName || member.email : t('settings.channelRoster.unknownMember')
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto border-sand-200 bg-sand-50 sm:max-w-[560px]">
        <SheetHeader className="border-b border-sand-200 pb-4">
          <SheetTitle className="text-h3 text-sand-900">{title}</SheetTitle>
          <SheetDescription className="text-caption text-sand-600">
            {isAdmin ? t('settings.channelRoster.adminDescription') : t('settings.channelRoster.selfDescription')}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-3 py-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-body-sm text-sand-500">
              <Loader2 size={16} className="animate-spin" />
              {t('settings.channelRoster.loading')}
            </div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-body-sm text-sand-500">{t('settings.channelRoster.empty')}</p>
          ) : (
            rows.map((row) => (
              <div
                key={row.id}
                className={cn(
                  'rounded-lg border bg-white p-4 shadow-card',
                  row.needsReconnect ? 'border-red-200' : 'border-sand-200',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {isAdmin && (
                      <p className="text-caption font-medium text-sand-500">
                        {t('settings.channelRoster.owner')}：<span className="text-sand-800">{ownerName(row)}</span>
                      </p>
                    )}
                    <p className="mt-0.5 truncate font-mono text-body-sm text-sand-900">{row.label}</p>
                    {row.usage && <p className="mt-0.5 font-mono text-[11px] text-sand-500">{row.usage}</p>}
                  </div>
                  <span
                    className={cn(
                      'flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium',
                      row.needsReconnect ? 'bg-red-100 text-red-700' : 'bg-success-bg text-success',
                    )}
                  >
                    {row.needsReconnect ? <AlertTriangle size={11} /> : <CheckCircle2 size={11} />}
                    {row.statusLabel}
                  </span>
                </div>
                {row.needsReconnect && row.onReconnect && (
                  <div className="mt-3 flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 border-red-300 px-2 text-caption text-red-700 hover:bg-red-50"
                      disabled={row.reconnecting}
                      onClick={row.onReconnect}
                    >
                      {row.reconnecting ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                      {t('settings.channelRoster.reconnect')}
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}

          <Button
            variant="outline"
            className="mt-1 w-full border-dashed border-sand-300 text-sand-700"
            onClick={onConnect}
          >
            <Plus size={14} />
            {connectLabel}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
