import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, KeyRound, Loader2, Mail, Pause, Play, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import type { MemberView } from '@aivoya/contracts'
import type { InvitePending, InviteView } from '@aivoya/contracts/auth/invites'

import { SettingsSection } from './Section'
import { getSession, type WorkspaceSession } from '@/lib/team/session'
import {
  createInvite,
  createMember,
  listInvites,
  listMembers,
  resetMemberPassword,
  revokeInvite,
  updateMember,
} from '@/lib/team/members-client'
import { createWorkspaceMember } from '@/lib/crm/client'
import {
  WORKSPACE_FUNCTIONS,
  functionLabel,
  isGrantableFunction,
  type WorkspaceFunctionId,
} from '@/lib/team/workspace-access'

/**
 * 团队与权限：管理员在此新增真实登录账号、按功能勾选授权、停用/启用成员。
 * 列表仅对拥有 team 功能（管理员）的账号可见——接口 403 时回退为只读的当前账户卡片，
 * 保证普通成员与离线场景仍能看到自己的身份与权限。
 */
export function TeamSection() {
  const fallback = useMemo(() => getSession(), [])
  const [members, setMembers] = useState<MemberView[] | null>(null)
  const [invites, setInvites] = useState<InvitePending[]>([])
  const [loading, setLoading] = useState(true)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [createdInvite, setCreatedInvite] = useState<InviteView | null>(null)
  const [resetLink, setResetLink] = useState<InviteView | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [pendingMirror, setPendingMirror] = useState<MirrorInput | null>(null)
  const [retryingMirror, setRetryingMirror] = useState(false)

  const refreshInvites = useCallback(async () => {
    try {
      setInvites(await listInvites())
    } catch {
      // 邀请列表读取失败不阻塞成员管理（例如后端尚未开通邀请接口）。
      setInvites([])
    }
  }, [])

  const refresh = useCallback(async () => {
    const result = await listMembers()
    if (result.ok) setMembers(result.data)
    else setMembers(null)
    setLoading(false)
    await refreshInvites()
  }, [refreshInvites])

  useEffect(() => {
    void Promise.resolve().then(refresh)
  }, [refresh])

  const canManage = members !== null

  async function toggleStatus(member: MemberView) {
    setRowError(null)
    setBusyId(member.membershipId)
    const next = member.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'
    const result = await updateMember(member.membershipId, { status: next })
    setBusyId(null)
    if (!result.ok) {
      setRowError(result.error.message)
      return
    }
    setNotice(next === 'SUSPENDED' ? '已停用该账号' : '已启用该账号')
    await refresh()
  }

  async function handleReset(member: MemberView) {
    setNotice(null)
    setRowError(null)
    setBusyId(member.membershipId)
    try {
      const link = await resetMemberPassword(member.membershipId)
      setResetLink(link)
      setNotice(`已生成 ${member.displayName} 的重置密码链接`)
    } catch (err) {
      setRowError(err instanceof Error ? err.message : '生成重置链接失败')
    } finally {
      setBusyId(null)
    }
  }

  async function handleRevoke(invite: InvitePending) {
    setRowError(null)
    setBusyId(invite.id)
    try {
      await revokeInvite(invite.id)
      setNotice(`已撤销对 ${invite.email} 的邀请`)
      await refreshInvites()
    } catch (err) {
      setRowError(err instanceof Error ? err.message : '撤销邀请失败')
    } finally {
      setBusyId(null)
    }
  }

  async function retryMirror() {
    if (!pendingMirror) return
    setRetryingMirror(true)
    const mirror = await createWorkspaceMember(pendingMirror)
    setRetryingMirror(false)
    if (!mirror.ok) {
      // The CRM client hands back the response body verbatim, so `error` is only present
      // when the service shaped it that way. Never dereference it blindly.
      setRowError(`仍未同步成功：${mirror.error?.message ?? '线索分配服务未返回原因。'}`)
      return
    }
    setPendingMirror(null)
    setRowError(null)
    setNotice(`${pendingMirror.displayName} 已进入线索分配名单`)
  }

  if (!canManage) {
    return <ReadOnlyCard session={fallback} pending={loading} />
  }

  return (
    <>
      <SettingsSection
        id="team"
        title="团队与权限"
        description="新增登录账号、按功能授权、停用或启用成员"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setNotice(null)
                setRowError(null)
                setDialog({ mode: 'invite' })
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-pine-300 bg-white px-3 py-1.5 text-body-sm font-medium text-pine-800 transition hover:bg-pine-50"
            >
              <Mail size={14} />
              邀请成员
            </button>
            <button
              type="button"
              onClick={() => {
                setNotice(null)
                setRowError(null)
                setDialog({ mode: 'create' })
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-pine-800 px-3 py-1.5 text-body-sm font-medium text-white transition hover:bg-pine-900"
            >
              <Plus size={14} />
              新增账号
            </button>
          </div>
        }
      >
        {notice && (
          <p className="mb-3 rounded-md border border-pine-200 bg-pine-50 px-3 py-2 text-caption text-pine-800">{notice}</p>
        )}
        {rowError && (
          <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">{rowError}</p>
        )}
        {pendingMirror && (
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
            <p className="text-caption text-amber-800">
              <span className="font-medium">{pendingMirror.displayName}</span> 可以登录，但还没进入线索分配名单，
              暂时无法被指派为线索负责人。这一步不会自动完成，需要手动重试。
            </p>
            <button
              type="button"
              disabled={retryingMirror}
              onClick={() => void retryMirror()}
              className="ml-auto inline-flex flex-none items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-caption text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
            >
              {retryingMirror ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
              重试同步
            </button>
          </div>
        )}
        <div className="flex flex-col gap-2">
          {members.map((member) => (
            <MemberRow
              key={member.membershipId}
              member={member}
              busy={busyId === member.membershipId}
              onEdit={() => {
                setNotice(null)
                setRowError(null)
                setDialog({ mode: 'edit', member })
              }}
              onToggleStatus={() => void toggleStatus(member)}
              onResetPassword={() => void handleReset(member)}
            />
          ))}
          {members.length === 0 && (
            <p className="rounded-md border border-dashed border-sand-200 px-3 py-6 text-center text-caption text-sand-500">
              暂无成员，点击「新增账号」创建第一个销售账号。
            </p>
          )}
        </div>

        {invites.length > 0 && (
          <div className="mt-5">
            <p className="mb-2 text-caption font-medium text-sand-600">待接受邀请</p>
            <div className="flex flex-col gap-2">
              {invites.map((invite) => (
                <PendingInviteRow
                  key={invite.id}
                  invite={invite}
                  busy={busyId === invite.id}
                  onRevoke={() => void handleRevoke(invite)}
                />
              ))}
            </div>
          </div>
        )}
      </SettingsSection>

      {dialog && dialog.mode === 'invite' && (
        <InviteDialog
          onClose={() => setDialog(null)}
          onCreated={async (invite) => {
            setDialog(null)
            setCreatedInvite(invite)
            toast.success('邀请链接已生成', { description: '把链接复制发给同事即可' })
            await refreshInvites()
          }}
        />
      )}

      {dialog && dialog.mode !== 'invite' && (
        <MemberDialog
          state={dialog}
          onClose={() => setDialog(null)}
          onSaved={async (message, mirrorToRetry) => {
            setDialog(null)
            setNotice(message)
            setPendingMirror(mirrorToRetry ?? null)
            await refresh()
          }}
        />
      )}

      {createdInvite && (
        <InviteLinkDialog invite={createdInvite} onClose={() => setCreatedInvite(null)} />
      )}

      {resetLink && (
        <InviteLinkDialog invite={resetLink} reset onClose={() => setResetLink(null)} />
      )}
    </>
  )
}

type DialogState = { mode: 'create' } | { mode: 'invite' } | { mode: 'edit'; member: MemberView }

/** The workspace-pool mirror input, kept so a failed sync can be retried by hand. */
type MirrorInput = { email: string; displayName: string; role: 'admin' | 'member'; userId: string }

function mirrorInputFor(member: MemberView): MirrorInput {
  return {
    email: member.email,
    displayName: member.displayName,
    role: member.isAdmin ? 'admin' : 'member',
    userId: member.userId,
  }
}

function MemberRow({
  member,
  busy,
  onEdit,
  onToggleStatus,
  onResetPassword,
}: {
  member: MemberView
  busy: boolean
  onEdit: () => void
  onToggleStatus: () => void
  onResetPassword: () => void
}) {
  const suspended = member.status === 'SUSPENDED'
  const accessLabel = member.isAdmin
    ? '全部功能'
    : member.functions.length
      ? member.functions.map(functionLabel).join('、')
      : '未分配功能'

  return (
    <div className="flex flex-wrap items-center justify-between rounded-md border border-pine-200 bg-pine-50/40 p-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-pine-800 text-body-sm font-semibold text-white">
          {Array.from(member.displayName.trim())[0] ?? '?'}
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
            <span className="truncate">{member.displayName}</span>
            {member.isAdmin && (
              <span className="inline-flex flex-none items-center gap-1 rounded-full bg-pine-800 px-2 py-0.5 text-caption font-medium text-white">
                <ShieldCheck size={11} />
                管理员
              </span>
            )}
            {member.isSelf && <span className="flex-none text-caption text-sand-400">（你）</span>}
            {suspended && (
              <span className="flex-none rounded-full bg-sand-200 px-2 py-0.5 text-caption text-sand-600">已停用</span>
            )}
          </p>
          <p className="truncate font-mono text-caption text-sand-500">{member.email}</p>
          <p className="truncate text-caption text-sand-600">{accessLabel}</p>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-1 rounded-md border border-sand-200 px-2.5 py-1 text-caption text-sand-700 transition hover:bg-sand-50"
        >
          <Settings2 size={12} />
          编辑权限
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onResetPassword}
          title="生成一条重置密码链接发给该成员"
          className="inline-flex items-center gap-1 rounded-md border border-sand-200 px-2.5 py-1 text-caption text-sand-700 transition hover:bg-sand-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />}
          重置密码
        </button>
        <button
          type="button"
          disabled={busy || member.isSelf}
          onClick={onToggleStatus}
          title={member.isSelf ? '无法停用自己的账号' : undefined}
          className="inline-flex items-center gap-1 rounded-md border border-sand-200 px-2.5 py-1 text-caption text-sand-700 transition hover:bg-sand-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : suspended ? <Play size={12} /> : <Pause size={12} />}
          {suspended ? '启用' : '停用'}
        </button>
      </div>
    </div>
  )
}

function MemberDialog({
  state,
  onClose,
  onSaved,
}: {
  state: DialogState
  onClose: () => void
  onSaved: (message: string, mirrorToRetry?: MirrorInput | null) => Promise<void>
}) {
  const editing = state.mode === 'edit'
  const existing = editing ? state.member : null
  const [email, setEmail] = useState(existing?.email ?? '')
  const [displayName, setDisplayName] = useState(existing?.displayName ?? '')
  const [password, setPassword] = useState('')
  const [isAdmin, setIsAdmin] = useState(existing?.isAdmin ?? false)
  const [functions, setFunctions] = useState<WorkspaceFunctionId[]>(existing?.functions ?? ['leads', 'inbox'])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  function toggle(id: WorkspaceFunctionId, enabled: boolean) {
    setFunctions((prev) => {
      const next = new Set(prev)
      if (enabled) next.add(id)
      else next.delete(id)
      return WORKSPACE_FUNCTIONS.filter((fn) => next.has(fn.id)).map((fn) => fn.id)
    })
  }

  async function submit() {
    setError(null)
    if (!editing) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError('请输入有效的邮箱地址。')
        return
      }
      if (!displayName.trim()) {
        setError('请输入姓名。')
        return
      }
      if (password.length < 12) {
        setError('初始密码至少 12 位。')
        return
      }
    }
    // Admins implicitly hold everything; otherwise keep only grantable ids.
    const grantable = isAdmin ? [] : functions.filter(isGrantableFunction)
    setSaving(true)

    if (editing && existing) {
      const result = await updateMember(existing.membershipId, { functions: grantable, isAdmin })
      setSaving(false)
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      await onSaved('已更新成员权限')
      return
    }

    const result = await createMember({
      email: email.trim().toLowerCase(),
      displayName: displayName.trim(),
      password,
      functions: grantable,
      isAdmin,
    })
    if (!result.ok) {
      setSaving(false)
      setError(result.error.message)
      return
    }
    // Mirror into the web pool so this account becomes an assignable + self-scoped owner.
    // The login already works without it, so a mirror failure is not fatal — but nothing
    // retries it in the background either. Hand the retry back to the admin instead of
    // promising a completion that never happens.
    const pending = mirrorInputFor(result.data)
    const mirror = await createWorkspaceMember(pending)
    setSaving(false)
    await onSaved(mirror.ok ? '账号已创建' : '账号已创建，但未进入线索分配名单', mirror.ok ? null : pending)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sand-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border border-sand-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-sand-100 px-4 py-3">
          <h3 className="text-body font-semibold text-sand-900">{editing ? '编辑成员权限' : '新增账号'}</h3>
          <button type="button" onClick={onClose} className="text-sand-400 transition hover:text-sand-700">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-4">
          {editing ? (
            <div>
              <p className="text-body-sm font-medium text-sand-900">{existing?.displayName}</p>
              <p className="font-mono text-caption text-sand-500">{existing?.email}</p>
            </div>
          ) : (
            <>
              <Field label="邮箱">
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="sales@example.com"
                  className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 text-body-sm outline-none focus:border-pine-500"
                />
              </Field>
              <Field label="姓名">
                <input
                  type="text"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="张三"
                  className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 text-body-sm outline-none focus:border-pine-500"
                />
              </Field>
              <Field label="初始密码（至少 12 位）">
                <input
                  type="text"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="至少 12 位，交付给该销售登录"
                  className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 font-mono text-body-sm outline-none focus:border-pine-500"
                />
              </Field>
            </>
          )}

          <label className="flex items-center gap-2 text-body-sm text-sand-800">
            <input type="checkbox" checked={isAdmin} onChange={(event) => setIsAdmin(event.target.checked)} />
            设为管理员（拥有全部功能与团队管理权限）
          </label>

          <div>
            <p className="mb-1.5 text-caption font-medium text-sand-600">功能权限</p>
            <div className="grid grid-cols-2 gap-1.5">
              {WORKSPACE_FUNCTIONS.map((fn) => {
                const checked = isAdmin || functions.includes(fn.id)
                const disabled = isAdmin || fn.adminOnly
                return (
                  <label
                    key={fn.id}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-caption ${
                      disabled ? 'border-sand-100 bg-sand-50 text-sand-400' : 'border-sand-200 text-sand-800'
                    }`}
                    title={fn.adminOnly ? '仅管理员可拥有' : fn.description}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => toggle(fn.id, event.target.checked)}
                    />
                    {fn.label}
                  </label>
                )
              })}
            </div>
            {isAdmin && <p className="mt-1.5 text-caption text-sand-400">管理员默认拥有全部功能，无需单独勾选。</p>}
          </div>

          {error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">{error}</p>}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-sand-100 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-sand-200 px-3 py-1.5 text-body-sm text-sand-700 transition hover:bg-sand-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void submit()}
            className="inline-flex items-center gap-1.5 rounded-md bg-pine-800 px-3 py-1.5 text-body-sm font-medium text-white transition hover:bg-pine-900 disabled:opacity-50"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {editing ? '保存' : '创建账号'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-caption font-medium text-sand-600">{label}</span>
      {children}
    </label>
  )
}

/** 待接受邀请行：只展示邮箱/姓名/角色 + 撤销。acceptUrl 出于安全不会在列表里回显。 */
function PendingInviteRow({
  invite,
  busy,
  onRevoke,
}: {
  invite: InvitePending
  busy: boolean
  onRevoke: () => void
}) {
  const accessLabel = invite.isAdmin
    ? '全部功能'
    : invite.functions.length
      ? invite.functions.map(functionLabel).join('、')
      : '未分配功能'
  const expires = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(new Date(invite.expiresAt))

  return (
    <div className="flex flex-wrap items-center justify-between rounded-md border border-amber-200 bg-amber-50/50 p-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-amber-500/90 text-white">
          <Mail size={14} />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
            <span className="truncate">{invite.displayName}</span>
            {invite.isAdmin && (
              <span className="inline-flex flex-none items-center gap-1 rounded-full bg-pine-800 px-2 py-0.5 text-caption font-medium text-white">
                <ShieldCheck size={11} />
                管理员
              </span>
            )}
            <span className="flex-none rounded-full bg-amber-200 px-2 py-0.5 text-caption text-amber-800">待接受</span>
          </p>
          <p className="truncate font-mono text-caption text-sand-500">{invite.email}</p>
          <p className="truncate text-caption text-sand-600">{accessLabel} · 有效期至 {expires}</p>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={onRevoke}
          className="inline-flex items-center gap-1 rounded-md border border-sand-200 px-2.5 py-1 text-caption text-sand-700 transition hover:bg-sand-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
          撤销
        </button>
      </div>
    </div>
  )
}

/** 邀请成员对话框：复用邮箱/姓名/功能/管理员字段，提交后创建邀请并回传 acceptUrl。 */
function InviteDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (invite: InviteView) => Promise<void>
}) {
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [functions, setFunctions] = useState<WorkspaceFunctionId[]>(['leads', 'inbox'])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  function toggle(id: WorkspaceFunctionId, enabled: boolean) {
    setFunctions((prev) => {
      const next = new Set(prev)
      if (enabled) next.add(id)
      else next.delete(id)
      return WORKSPACE_FUNCTIONS.filter((fn) => next.has(fn.id)).map((fn) => fn.id)
    })
  }

  async function submit() {
    setError(null)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('请输入有效的邮箱地址。')
      return
    }
    if (!displayName.trim()) {
      setError('请输入姓名。')
      return
    }
    const grantable = isAdmin ? [] : functions.filter(isGrantableFunction)
    setSaving(true)
    try {
      const invite = await createInvite({
        email: email.trim().toLowerCase(),
        displayName: displayName.trim(),
        functions: grantable,
        isAdmin,
      })
      await onCreated(invite)
    } catch (err) {
      setSaving(false)
      setError(err instanceof Error ? err.message : '生成邀请失败')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sand-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border border-sand-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-sand-100 px-4 py-3">
          <h3 className="text-body font-semibold text-sand-900">邀请成员</h3>
          <button type="button" onClick={onClose} className="text-sand-400 transition hover:text-sand-700">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-4">
          <p className="rounded-md border border-pine-100 bg-pine-50/60 px-3 py-2 text-caption text-pine-800">
            生成一条邀请链接，把它发给同事。他们打开后自行设置密码即可登录，无需你代设密码。
          </p>
          <Field label="邮箱">
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="sales@example.com"
              className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 text-body-sm outline-none focus:border-pine-500"
            />
          </Field>
          <Field label="姓名">
            <input
              type="text"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="张三"
              className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 text-body-sm outline-none focus:border-pine-500"
            />
          </Field>

          <label className="flex items-center gap-2 text-body-sm text-sand-800">
            <input type="checkbox" checked={isAdmin} onChange={(event) => setIsAdmin(event.target.checked)} />
            设为管理员（拥有全部功能与团队管理权限）
          </label>

          <div>
            <p className="mb-1.5 text-caption font-medium text-sand-600">功能权限</p>
            <div className="grid grid-cols-2 gap-1.5">
              {WORKSPACE_FUNCTIONS.map((fn) => {
                const checked = isAdmin || functions.includes(fn.id)
                const disabled = isAdmin || fn.adminOnly
                return (
                  <label
                    key={fn.id}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-caption ${
                      disabled ? 'border-sand-100 bg-sand-50 text-sand-400' : 'border-sand-200 text-sand-800'
                    }`}
                    title={fn.adminOnly ? '仅管理员可拥有' : fn.description}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => toggle(fn.id, event.target.checked)}
                    />
                    {fn.label}
                  </label>
                )
              })}
            </div>
            {isAdmin && <p className="mt-1.5 text-caption text-sand-400">管理员默认拥有全部功能，无需单独勾选。</p>}
          </div>

          {error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">{error}</p>}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-sand-100 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-sand-200 px-3 py-1.5 text-body-sm text-sand-700 transition hover:bg-sand-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void submit()}
            className="inline-flex items-center gap-1.5 rounded-md bg-pine-800 px-3 py-1.5 text-body-sm font-medium text-white transition hover:bg-pine-900 disabled:opacity-50"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            生成邀请链接
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 邀请/重置生成后的结果：只读展示 acceptUrl + 复制按钮。链接仅此一次返回。
 * reset=true 时用于「重置密码」——文案改为让成员打开链接后设置新密码。
 */
function InviteLinkDialog({ invite, onClose, reset = false }: { invite: InviteView; onClose: () => void; reset?: boolean }) {
  const heading = reset ? '重置密码链接已生成' : '邀请链接已生成'
  const hint = reset
    ? '把链接发给该成员，他们打开后设置新密码即可重新登录（旧密码已失效）。此链接只显示这一次，请及时复制。'
    : '把链接发给同事，他们打开后自行设置密码即可登录。此链接只显示这一次，请及时复制。'
  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.acceptUrl)
      toast.success(reset ? '重置链接已复制' : '邀请链接已复制', { description: hint })
    } catch {
      toast.error('复制失败，请手动选择链接复制')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sand-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border border-sand-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-sand-100 px-4 py-3">
          <h3 className="text-body font-semibold text-sand-900">{heading}</h3>
          <button type="button" onClick={onClose} className="text-sand-400 transition hover:text-sand-700">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-4">
          <div>
            <p className="text-body-sm font-medium text-sand-900">{invite.displayName}</p>
            <p className="font-mono text-caption text-sand-500">{invite.email}</p>
          </div>
          <p className="rounded-md border border-pine-100 bg-pine-50/60 px-3 py-2 text-caption text-pine-800">
            {hint}
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={invite.acceptUrl}
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 rounded-md border border-sand-200 bg-sand-50 px-2.5 py-1.5 font-mono text-caption text-sand-700 outline-none"
            />
            <button
              type="button"
              onClick={() => void copy()}
              className="ml-auto inline-flex flex-none items-center gap-1.5 rounded-md bg-pine-800 px-3 py-1.5 text-body-sm font-medium text-white transition hover:bg-pine-900"
            >
              <Copy size={14} />
              复制链接
            </button>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-sand-100 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-sand-200 px-3 py-1.5 text-body-sm text-sand-700 transition hover:bg-sand-50"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  )
}

/** Read-only fallback: shown while loading and for non-admin accounts (API returns 403). */
function ReadOnlyCard({ session, pending }: { session: WorkspaceSession | null; pending: boolean }) {
  if (!session) {
    return (
      <SettingsSection id="team" title="团队与权限" description="当前账户与功能权限">
        <p className="rounded-md border border-dashed border-sand-200 px-3 py-6 text-center text-caption text-sand-500">
          {pending ? '正在读取当前账户…' : '未读取到已登录账户。'}
        </p>
      </SettingsSection>
    )
  }
  const isAdmin = session.role === 'admin'
  const roleLabel = isAdmin ? '管理员' : '成员'
  const accessLabel = isAdmin ? '全部功能' : `已分配 ${session.functions.length} 项功能`

  return (
    <SettingsSection id="team" title="团队与权限" description="当前账户与功能权限">
      <div className="flex flex-wrap items-center justify-between rounded-md border border-pine-200 bg-pine-50/50 p-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-pine-800 text-body-sm font-semibold text-white">
            {Array.from(session.displayName.trim())[0] ?? '?'}
          </span>
          <div>
            <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
              {session.displayName}
              <span className="inline-flex items-center gap-1 rounded-full bg-pine-800 px-2 py-0.5 text-caption font-medium text-white">
                <ShieldCheck size={11} />
                {roleLabel}
              </span>
            </p>
            <p className="font-mono text-caption text-sand-500">{session.email}</p>
          </div>
        </div>
        <span className="ml-auto text-caption text-sand-600">{pending ? '加载中…' : accessLabel}</span>
      </div>
    </SettingsSection>
  )
}
