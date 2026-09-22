import { useState } from 'react'
import { loginFailureKey, loginResponseError } from '@/lib/team/login-errors'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { clearSession, setSession } from '@/lib/team/session'
import { sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import { originalText } from '@/i18n/types'
import '@/i18n/catalogs/internal/register'

const COPYRIGHT_COMPANY = originalText('© 2026 宁波引擎数智人工智能有限公司')

/**
 * 运营后台内部登录（与客户端登录分离）。
 *
 * 仅 `system.admin`（Aivoya 内部团队）可进入；普通客户账号即使密码正确也会被拒绝并登出。
 * 使用 remember=true，按设备策略无需人机验证，保持内部登录简洁。成功后直达 /admin/billing，
 * 不经过客户仪表盘。
 */
export default function AdminLogin() {
  const [needsWebVerification, setNeedsWebVerification] = useState(false)
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (loading) return
    if (!email.trim() || !password.trim()) {
      setError('admin.loginRequired')
      return
    }
    setLoading(true)
    setError('')
    setNeedsWebVerification(false)
    try {
      const intent = await fetch('/api/v1/auth/login-intent', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), remember: true }),
      })
      if (!intent.ok) throw new Error('UNAVAILABLE')
      const { challengeRequired } = (await intent.json()) as { challengeRequired: boolean }
      if (challengeRequired) throw new Error('CHALLENGE')

      const login = await fetch('/api/v1/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, remember: true }),
      })
      if (!login.ok) throw await loginResponseError(login, 'login')

      const meRes = await fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      if (!meRes.ok) throw await loginResponseError(meRes, 'workspace')
      const me = (await meRes.json()) as MeSnapshot

      if (!me.permissions?.includes('system.admin')) {
        // 有效账号但不是内部运营账号：立即登出，拒绝进入后台。
        try {
          await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' })
        } catch {
          // 忽略登出错误，仍清理本地会话。
        }
        clearSession()
        throw new Error('NOT_OPERATOR')
      }

      setSession(sessionFromMe(me))
      navigate('/billing', { replace: true })
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      setNeedsWebVerification(code === 'CHALLENGE')
      setError(
        code === 'NOT_OPERATOR'
          ? 'admin.notOperator'
          : code === 'CHALLENGE'
            ? 'cx-auth.failure.operatorChallenge'
            : code === 'UNAVAILABLE'
              ? 'admin.authUnavailable'
              : loginFailureKey(err),
      )
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-pine-950 px-6 py-10">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 32px), repeating-linear-gradient(90deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 32px)',
        }}
      />
      <div className="relative w-full max-w-[400px] rounded-xl border border-pine-800 bg-pine-900/60 p-8 shadow-2xl backdrop-blur">
        <div className="mb-5 flex justify-end"><LanguageToggle /></div>
        <div className="flex items-center gap-2.5">
          <img src="./logo-light.svg" alt="Aivoya" className="h-8 w-8" />
          <span className="font-display text-body font-bold text-[#E9F0EA]">{t('admin.brand')}</span>
        </div>
        <h1 className="mt-5 text-h2 text-[#F2F7F4]">{t('admin.internalLogin')}</h1>
        <p className="mt-1 flex items-center gap-1.5 text-body-sm text-pine-300">
          <ShieldCheck size={14} />
          {t('admin.internalOnly')}
        </p>

        <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="internal@szyqai.com"
            aria-label={t('admin.email')}
            autoComplete="username"
            className="h-11 w-full rounded-md border border-pine-700 bg-pine-950/60 px-3.5 text-body text-[#E9F0EA] placeholder:text-pine-400 outline-none transition focus:border-amber-400/70 focus:ring-2 focus:ring-amber-400/20"
          />
          <div className="relative">
            <input
              type={showPwd ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('admin.passwordPlaceholder')}
              aria-label={t('admin.password')}
              autoComplete="current-password"
              className="h-11 w-full rounded-md border border-pine-700 bg-pine-950/60 px-3.5 pr-10 text-body text-[#E9F0EA] placeholder:text-pine-400 outline-none transition focus:border-amber-400/70 focus:ring-2 focus:ring-amber-400/20"
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-pine-400 hover:text-pine-200"
              aria-label={t(showPwd ? 'admin.hidePassword' : 'admin.showPassword')}
              tabIndex={-1}
            >
              {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {error && (
            <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-caption text-red-300">
              {t(error)}
            </p>
          )}
          {needsWebVerification && <button type="button" className="text-sm text-amber-300 underline" onClick={() => navigate('/login')}>{t('cx-auth.failure.openWebVerification')}</button>}
          <button
            type="submit"
            disabled={loading}
            className={cn(
              'mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-md bg-amber-500 text-body-sm font-semibold text-pine-950 transition hover:bg-amber-400 active:scale-[0.99] disabled:opacity-70',
            )}
          >
            {loading ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                {t('admin.signingIn')}
              </>
            ) : (
              t('admin.signIn')
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-caption text-pine-400">{t('admin.copyright', { company: COPYRIGHT_COMPANY })}</p>
      </div>
    </div>
  )
}
