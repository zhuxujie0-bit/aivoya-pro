import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Pause, Play, Plus, RefreshCw, Settings2, ShieldCheck, X } from 'lucide-react'
import type { MemberView } from '@aivoya/contracts'

import { SettingsSection } from './Section'
import { getSession, type WorkspaceSession } from '@/lib/team/session'
import { createMember, listMembers, updateMember } from '@/lib/team/members-client'
import { createWorkspaceMember } from '@/lib/crm/client'
import {
  WORKSPACE_FUNCTIONS,
  functionLabel,
  isGrantableFunction,
  type WorkspaceFunctionId,
} from '@/lib/team/workspace-access'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey, TranslationVars } from '@/i18n/types'

const FUNCTION_COPY: Record<string, { labelKey: TranslationKey; descriptionKey: TranslationKey }> = {
  leads: { labelKey: 'settings.team.function.leads.label', descriptionKey: 'settings.team.function.leads.description' },
  discovery: { labelKey: 'settings.team.function.discovery.label', descriptionKey: 'settings.team.function.discovery.description' },
  campaigns: { labelKey: 'settings.team.function.campaigns.label', descriptionKey: 'settings.team.function.campaigns.description' },
  inbox: { labelKey: 'settings.team.function.inbox.label', descriptionKey: 'settings.team.function.inbox.description' },
  content: { labelKey: 'settings.team.function.content.label', descriptionKey: 'settings.team.function.content.description' },
  analytics: { labelKey: 'settings.team.function.analytics.label', descriptionKey: 'settings.team.function.analytics.description' },
  integrations: { labelKey: 'settings.team.function.integrations.label', descriptionKey: 'settings.team.function.integrations.description' },
  billing: { labelKey: 'settings.team.function.billing.label', descriptionKey: 'settings.team.function.billing.description' },
  compliance: { labelKey: 'settings.team.function.compliance.label', descriptionKey: 'settings.team.function.compliance.description' },
  team: { labelKey: 'settings.team.function.team.label', descriptionKey: 'settings.team.function.team.description' },
}

type LocalMessage = { kind: 'local'; key: TranslationKey; vars?: TranslationVars }
type ErrorMessage =
  | LocalMessage
  | { kind: 'source'; message: string }
  | { kind: 'mirror'; message?: string }

/**
 * 团队与权限：管理员在此新增真实登录账号、按功能勾选授权、停用/启用成员。
 * 列表仅对拥有 team 功能（管理员）的账号可见——接口 403 时回退为只读的当前账户卡片，
 * 保证普通成员与离线场景仍能看到自己的身份与权限。
 */
export function TeamSection() {
  const { t } = useLanguage()
  const fallback = useMemo(() => getSession(), [])
  const [members, setMembers] = useState<MemberView[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<LocalMessage | null>(null)
  const [rowError, setRowError] = useState<ErrorMessage | null>(null)
  const [pendingMirror, setPendingMirror] = useState<MirrorInput | null>(null)
  const [retryingMirror, setRetryingMirror] = useState(false)

  const refresh = useCallback(async () => {
    const result = await listMembers()
    if (result.ok) setMembers(result.data)
    else setMembers(null)
    setLoading(false)
  }, [])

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
      setRowError({ kind: 'source', message: result.error.message })
      return
    }
    setNotice({ kind: 'local', key: next === 'SUSPENDED' ? 'settings.team.accountSuspended' : 'settings.team.accountEnabled' })
    await refresh()
  }

  async function retryMirror() {
    if (!pendingMirror) return
    setRetryingMirror(true)
    const mirror = await createWorkspaceMember(pendingMirror)
    setRetryingMirror(false)
    if (!mirror.ok) {
      // The CRM client hands back the response body verbatim, so `error` is only present
      // when the service shaped it that way. Never dereference it blindly.
      setRowError({ kind: 'mirror', message: mirror.error?.message })
      return
    }
    setPendingMirror(null)
    setRowError(null)
    setNotice({ kind: 'local', key: 'settings.team.mirrorSuccess', vars: { name: pendingMirror.displayName } })
  }

  if (!canManage) {
    return <ReadOnlyCard session={fallback} pending={loading} />
  }

  return (
    <>
      <SettingsSection
        id="team"
        title={t('settings.team.title')}
        description={t('settings.team.description')}
        actions={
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
            {t('settings.team.addAccount')}
          </button>
        }
      >
        {notice && (
          <p className="mb-3 rounded-md border border-pine-200 bg-pine-50 px-3 py-2 text-caption text-pine-800">{t(notice.key, notice.vars)}</p>
        )}
        {rowError && (
          <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">
            {rowError.kind === 'source'
              ? rowError.message
              : rowError.kind === 'mirror'
                ? t('settings.team.mirrorRetryFailed', { message: rowError.message ?? t('settings.team.mirrorReasonMissing') })
                : t(rowError.key, rowError.vars)}
          </p>
        )}
        {pendingMirror && (
          <div className="mb-3 flex items-start justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
            <p className="text-caption text-amber-800">
              <span className="font-medium">{pendingMirror.displayName}</span>{' '}
              {t('settings.team.mirrorPendingSuffix')}
            </p>
            <button
              type="button"
              disabled={retryingMirror}
              onClick={() => void retryMirror()}
              className="inline-flex flex-none items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-caption text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
            >
              {retryingMirror ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
              {t('settings.team.retrySync')}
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
            />
          ))}
          {members.length === 0 && (
            <p className="rounded-md border border-dashed border-sand-200 px-3 py-6 text-center text-caption text-sand-500">
              {t('settings.team.empty')}
            </p>
          )}
        </div>
      </SettingsSection>

      {dialog && (
        <MemberDialog
          state={dialog}
          onClose={() => setDialog(null)}
          onSaved={async (messageKey, mirrorToRetry) => {
            setDialog(null)
            setNotice({ kind: 'local', key: messageKey })
            setPendingMirror(mirrorToRetry ?? null)
            await refresh()
          }}
        />
      )}
    </>
  )
}

type DialogState = { mode: 'create' } | { mode: 'edit'; member: MemberView }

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
}: {
  member: MemberView
  busy: boolean
  onEdit: () => void
  onToggleStatus: () => void
}) {
  const { locale, t } = useLanguage()
  const suspended = member.status === 'SUSPENDED'
  const accessLabel = member.isAdmin
    ? t('settings.team.allFunctions')
    : member.functions.length
      ? member.functions.map((id) => Object.hasOwn(FUNCTION_COPY, id) ? t(FUNCTION_COPY[id].labelKey) : functionLabel(id)).join(locale === 'zh' ? '、' : ', ')
      : t('settings.team.noFunctions')

  return (
    <div className="flex items-center justify-between rounded-md border border-pine-200 bg-pine-50/40 p-3">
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
                {t('settings.team.admin')}
              </span>
            )}
            {member.isSelf && <span className="flex-none text-caption text-sand-400">{t('settings.team.you')}</span>}
            {suspended && (
              <span className="flex-none rounded-full bg-sand-200 px-2 py-0.5 text-caption text-sand-600">{t('settings.team.suspended')}</span>
            )}
          </p>
          <p className="truncate font-mono text-caption text-sand-500">{member.email}</p>
          <p className="truncate text-caption text-sand-600">{accessLabel}</p>
        </div>
      </div>
      <div className="flex flex-none items-center gap-1.5">
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-1 rounded-md border border-sand-200 px-2.5 py-1 text-caption text-sand-700 transition hover:bg-sand-50"
        >
          <Settings2 size={12} />
          {t('settings.team.editPermissions')}
        </button>
        <button
          type="button"
          disabled={busy || member.isSelf}
          onClick={onToggleStatus}
          title={member.isSelf ? t('settings.team.cannotSuspendSelf') : undefined}
          className="inline-flex items-center gap-1 rounded-md border border-sand-200 px-2.5 py-1 text-caption text-sand-700 transition hover:bg-sand-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : suspended ? <Play size={12} /> : <Pause size={12} />}
          {t(suspended ? 'settings.team.enable' : 'settings.team.suspend')}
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
  onSaved: (messageKey: TranslationKey, mirrorToRetry?: MirrorInput | null) => Promise<void>
}) {
  const { t } = useLanguage()
  const editing = state.mode === 'edit'
  const existing = editing ? state.member : null
  const [email, setEmail] = useState(existing?.email ?? '')
  const [displayName, setDisplayName] = useState(existing?.displayName ?? '')
  const [password, setPassword] = useState('')
  const [isAdmin, setIsAdmin] = useState(existing?.isAdmin ?? false)
  const [functions, setFunctions] = useState<WorkspaceFunctionId[]>(existing?.functions ?? ['leads', 'inbox'])
  const [error, setError] = useState<ErrorMessage | null>(null)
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
        setError({ kind: 'local', key: 'settings.team.invalidEmail' })
        return
      }
      if (!displayName.trim()) {
        setError({ kind: 'local', key: 'settings.team.nameRequired' })
        return
      }
      if (password.length < 12) {
        setError({ kind: 'local', key: 'settings.team.passwordTooShort' })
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
        setError({ kind: 'source', message: result.error.message })
        return
      }
      await onSaved('settings.team.permissionsUpdated')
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
      setError({ kind: 'source', message: result.error.message })
      return
    }
    // Mirror into the web pool so this account becomes an assignable + self-scoped owner.
    // The login already works without it, so a mirror failure is not fatal — but nothing
    // retries it in the background either. Hand the retry back to the admin instead of
    // promising a completion that never happens.
    const pending = mirrorInputFor(result.data)
    const mirror = await createWorkspaceMember(pending)
    setSaving(false)
    await onSaved(mirror.ok ? 'settings.team.accountCreated' : 'settings.team.accountCreatedMirrorPending', mirror.ok ? null : pending)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sand-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border border-sand-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-sand-100 px-4 py-3">
          <h3 className="text-body font-semibold text-sand-900">{t(editing ? 'settings.team.editMemberPermissions' : 'settings.team.addAccount')}</h3>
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
              <Field label={t('settings.team.email')}>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="sales@example.com"
                  className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 text-body-sm outline-none focus:border-pine-500"
                />
              </Field>
              <Field label={t('settings.team.name')}>
                <input
                  type="text"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder={t('settings.team.namePlaceholder')}
                  className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 text-body-sm outline-none focus:border-pine-500"
                />
              </Field>
              <Field label={t('settings.team.initialPassword')}>
                <input
                  type="text"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={t('settings.team.passwordPlaceholder')}
                  className="w-full rounded-md border border-sand-200 px-2.5 py-1.5 font-mono text-body-sm outline-none focus:border-pine-500"
                />
              </Field>
            </>
          )}

          <label className="flex items-center gap-2 text-body-sm text-sand-800">
            <input type="checkbox" checked={isAdmin} onChange={(event) => setIsAdmin(event.target.checked)} />
            {t('settings.team.makeAdmin')}
          </label>

          <div>
            <p className="mb-1.5 text-caption font-medium text-sand-600">{t('settings.team.functionPermissions')}</p>
            <div className="grid grid-cols-2 gap-1.5">
              {WORKSPACE_FUNCTIONS.map((fn) => {
                const checked = isAdmin || functions.includes(fn.id)
                const disabled = isAdmin || fn.adminOnly
                const copy = Object.hasOwn(FUNCTION_COPY, fn.id) ? FUNCTION_COPY[fn.id] : null
                return (
                  <label
                    key={fn.id}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-caption ${
                      disabled ? 'border-sand-100 bg-sand-50 text-sand-400' : 'border-sand-200 text-sand-800'
                    }`}
                    title={fn.adminOnly ? t('settings.team.adminOnly') : copy ? t(copy.descriptionKey) : fn.description}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => toggle(fn.id, event.target.checked)}
                    />
                    {copy ? t(copy.labelKey) : fn.label}
                  </label>
                )
              })}
            </div>
            {isAdmin && <p className="mt-1.5 text-caption text-sand-400">{t('settings.team.adminHasAll')}</p>}
          </div>

          {error && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">
              {error.kind === 'source' ? error.message : error.kind === 'local' ? t(error.key, error.vars) : null}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-sand-100 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-sand-200 px-3 py-1.5 text-body-sm text-sand-700 transition hover:bg-sand-50"
          >
            {t('settings.team.cancel')}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void submit()}
            className="inline-flex items-center gap-1.5 rounded-md bg-pine-800 px-3 py-1.5 text-body-sm font-medium text-white transition hover:bg-pine-900 disabled:opacity-50"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {t(editing ? 'settings.team.save' : 'settings.team.createAccount')}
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

/** Read-only fallback: shown while loading and for non-admin accounts (API returns 403). */
function ReadOnlyCard({ session, pending }: { session: WorkspaceSession | null; pending: boolean }) {
  const { t } = useLanguage()
  if (!session) {
    return (
      <SettingsSection id="team" title={t('settings.team.title')} description={t('settings.team.currentAccountDescription')}>
        <p className="rounded-md border border-dashed border-sand-200 px-3 py-6 text-center text-caption text-sand-500">
          {t(pending ? 'settings.team.loadingAccount' : 'settings.team.noAccount')}
        </p>
      </SettingsSection>
    )
  }
  const isAdmin = session.role === 'admin'
  const roleLabel = t(isAdmin ? 'settings.team.admin' : 'settings.team.member')
  const accessLabel = isAdmin ? t('settings.team.allFunctions') : t('settings.team.assignedFunctions', { count: session.functions.length })

  return (
    <SettingsSection id="team" title={t('settings.team.title')} description={t('settings.team.currentAccountDescription')}>
      <div className="flex items-center justify-between rounded-md border border-pine-200 bg-pine-50/50 p-3">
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
        <span className="text-caption text-sand-600">{pending ? t('settings.team.loading') : accessLabel}</span>
      </div>
    </SettingsSection>
  )
}
