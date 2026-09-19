// 客户分组管理：改名、删除分组、移出组内客户。
//
// 此前分组只能「创建」和「加人」——建错名字改不了、建多了删不掉、加错人也移不出去，
// 只能一直堆着。加入分组的弹窗（AddToGroupDialog）定位是「把选中客户放进某个分组」，
// 管理动作塞进去会让那个流程变重，所以单独一个入口。
//
// 两处危险动作都要确认，且把后果说清楚：
//   删除分组 —— 只解除分组关系，客户仍在客户库（用户最怕的是「删组把客户删了」）
//   移出客户 —— 同理，只是不再属于这个分组
import { useEffect, useMemo, useState } from 'react'
import { Loader2, Pencil, Trash2, UserRoundMinus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  deleteCustomerGroup, removeLeadFromGroup, renameCustomerGroup,
  type CustomerGroupSummary,
} from '@/lib/crm/groups-client'
import { listTask3LeadPage } from './lead-page-client'
import { contactDisplayName } from './task3-leads-adapter'
import { buildLeadPageQuery } from './pagination'
import { useLanguage } from '@/i18n/LanguageProvider'

interface ManageGroupsDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly groups: readonly CustomerGroupSummary[]
  readonly apiBaseUrl?: string
  /** 分组或成员发生变化后通知父级重拉分组与列表 */
  readonly onChanged: () => void
}

interface MemberRow {
  readonly id: string
  readonly company: string
  readonly contact: string
}

export function ManageGroupsDialog({ open, onOpenChange, groups, apiBaseUrl, onChanged }: ManageGroupsDialogProps) {
  const { t } = useLanguage()
  const config = useMemo(() => (apiBaseUrl ? { apiBaseUrl } : {}), [apiBaseUrl])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<CustomerGroupSummary | null>(null)
  // 展开查看成员的分组；null = 都没展开
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // 按分组 id 存成员结果：避免展开 A 后又快速切到 B，A 的慢响应回来把 B 的成员覆盖掉
  const [membersState, setMembersState] = useState<{ groupId: string; rows: MemberRow[] } | null>(null)
  const members = expandedId && membersState?.groupId === expandedId ? membersState.rows : []
  const membersLoading = Boolean(expandedId) && membersState?.groupId !== expandedId

  // 关闭时复位，下次打开是干净状态（渲染期间直接调整状态，替代原来响应 open 变化的 effect）
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open) {
      setEditingId(null)
      setExpandedId(null)
      setDeleteTarget(null)
    }
  }

  useEffect(() => {
    if (!expandedId) return
    let cancelled = false
    // 复用客户库分页的分组筛选，不另造接口
    void listTask3LeadPage(
      buildLeadPageQuery({
        page: 1,
        pageSize: 100,
        search: '',
        tab: 'pool',
        view: 'square',
        group: expandedId,
        countries: new Set<string>(),
        stages: new Set<string>(),
        sources: new Set<string>(),
        verifReq: new Set<number>(),
        scoreBand: 'all',
        sort: 'recent',
        dir: 'desc',
      }),
      config,
    ).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setMembersState({
          groupId: expandedId,
          rows: (result.leads ?? []).map((raw) => {
            const row = (raw ?? {}) as Record<string, unknown>
            const company = (row.company ?? {}) as Record<string, unknown>
            const contact = (row.contact ?? {}) as Record<string, unknown>
            return {
              id: typeof row.id === 'string' ? row.id : '',
              company: typeof company.name === 'string' ? company.name : '',
              // 复用客户库适配器里的同一套降级（姓名 → 邮箱 → 空），
              // 不在这里重写，也就不会再出现一份绕过字典的中文字面量。
              contact: contactDisplayName(contact),
            }
          }).filter((m) => m.id),
        })
      } else {
        setMembersState({ groupId: expandedId, rows: [] })
      }
    })
    return () => { cancelled = true }
  }, [expandedId, config])

  const submitRename = async (group: CustomerGroupSummary) => {
    const name = draftName.trim()
    if (!name || name === group.name) {
      setEditingId(null)
      return
    }
    setBusyId(group.id)
    const result = await renameCustomerGroup(group.id, name, config)
    setBusyId(null)
    if (result.ok) {
      setEditingId(null)
      toast.success(t('groups.renamed'))
      onChanged()
    } else {
      // 重名是最常见的失败，单独给一句能照着改的提示
      toast.error(result.error?.code === 'group_duplicate' ? t('groups.duplicateName') : t('groups.renameFailed'), {
        description: result.error?.code === 'group_duplicate' ? undefined : result.error?.message,
      })
    }
  }

  const confirmDelete = async () => {
    const group = deleteTarget
    if (!group) return
    setBusyId(group.id)
    const result = await deleteCustomerGroup(group.id, config)
    setBusyId(null)
    setDeleteTarget(null)
    if (result.ok) {
      if (expandedId === group.id) setExpandedId(null)
      toast.success(t('groups.deleted'), { description: t('groups.deletedKeepsCustomers') })
      onChanged()
    } else {
      toast.error(t('groups.deleteFailed'), { description: result.error?.message })
    }
  }

  const removeMember = async (groupId: string, leadId: string) => {
    setBusyId(leadId)
    const result = await removeLeadFromGroup(groupId, leadId, config)
    setBusyId(null)
    if (result.ok) {
      setMembersState((prev) => (prev && prev.groupId === groupId
        ? { groupId: prev.groupId, rows: prev.rows.filter((m) => m.id !== leadId) }
        : prev))
      toast.success(t('groups.memberRemoved'), { description: t('groups.deletedKeepsCustomers') })
      onChanged()
    } else {
      toast.error(t('groups.memberRemoveFailed'), { description: result.error?.message })
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t('groups.manageTitle')}</DialogTitle>
            <DialogDescription>{t('groups.manageDescription')}</DialogDescription>
          </DialogHeader>

          {groups.length === 0 ? (
            <p className="py-8 text-center text-body-sm text-sand-500">{t('groups.manageEmpty')}</p>
          ) : (
            <div className="max-h-[420px] overflow-y-auto overscroll-contain">
              {groups.map((group) => (
                <div key={group.id} className="border-b border-sand-200 last:border-b-0">
                  <div className="flex items-center gap-2 py-2.5">
                    {editingId === group.id ? (
                      <>
                        <Input
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void submitRename(group)
                            if (e.key === 'Escape') setEditingId(null)
                          }}
                          autoFocus
                          maxLength={120}
                          className="h-8 flex-1"
                        />
                        <Button size="sm" onClick={() => void submitRename(group)} disabled={busyId === group.id}>
                          {busyId === group.id ? <Loader2 size={13} className="animate-spin" /> : t('groups.save')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                          {t('groups.cancel')}
                        </Button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setExpandedId(expandedId === group.id ? null : group.id)}
                          className="min-w-0 flex-1 cursor-pointer text-left"
                        >
                          <span className="truncate text-body-sm font-medium text-sand-900">{group.name}</span>
                          <span className="ml-2 font-mono text-caption text-sand-500">{group.memberCount}</span>
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-sand-600"
                          onClick={() => { setEditingId(group.id); setDraftName(group.name) }}
                        >
                          <Pencil size={13} />
                          {t('groups.rename')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-sand-600"
                          onClick={() => setDeleteTarget(group)}
                        >
                          <Trash2 size={13} />
                          {t('groups.delete')}
                        </Button>
                      </>
                    )}
                  </div>

                  {expandedId === group.id && (
                    <div className="pb-3 pl-2">
                      {membersLoading ? (
                        <p className="flex items-center gap-1.5 py-2 text-caption text-sand-500">
                          <Loader2 size={12} className="animate-spin" />
                          {t('groups.membersLoading')}
                        </p>
                      ) : members.length === 0 ? (
                        <p className="py-2 text-caption text-sand-500">{t('groups.membersEmpty')}</p>
                      ) : (
                        members.map((m) => (
                          <div key={m.id} className="flex items-center gap-2 py-1.5">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-caption text-sand-800">{m.company}</p>
                              {m.contact && <p className="truncate text-micro text-sand-500">{m.contact}</p>}
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-sand-500"
                              onClick={() => void removeMember(group.id, m.id)}
                              disabled={busyId === m.id}
                              aria-label={t('groups.removeMember')}
                            >
                              {busyId === m.id ? <Loader2 size={12} className="animate-spin" /> : <UserRoundMinus size={12} />}
                            </Button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 删除确认：把「客户不会被删」写进正文，这是用户此刻最担心的事 */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(next) => { if (!next) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('groups.deleteConfirmTitle', { name: deleteTarget?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('groups.deleteConfirmDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('groups.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmDelete()}>{t('groups.confirmDelete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
