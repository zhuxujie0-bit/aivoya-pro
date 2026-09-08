import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import type { InvitePreview } from '@aivoya/contracts/auth/invites'
import { cn } from '@/lib/utils'
import { setSession } from '@/lib/team/session'
import { sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import type { TranslationKey } from '@/i18n/types'

const EASE_EXPO = [0.16, 1, 0.3, 1] as [number, number, number, number]

type LoadState =
  | { phase: 'loading' }
  | { phase: 'invalid' }
  | { phase: 'ready'; preview: InvitePreview }

/**
 * 接受邀请页：同事打开管理员发来的邀请链接后，在此确认公司与邮箱、自行设置密码即可登录。
 * 公共路由（不在 AppLayout 内），样式沿用登录页。token 从查询参数读取。
 */
export default function AcceptInvite() {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const translateRef = useRef(t)
  useLayoutEffect(() => { translateRef.current = t }, [t])
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''

  const [state, setState] = useState<LoadState>({ phase: 'loading' })
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!token) {
      setState({ phase: 'invalid' })
      return
    }
    void (async () => {
      try {
        const response = await fetch(`/api/v1/invites/${encodeURIComponent(token)}/preview`, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        })
        if (!response.ok) throw new Error('INVITE_INVALID')
        const preview = (await response.json()) as InvitePreview
        if (cancelled) return
        if (!preview.valid) setState({ phase: 'invalid' })
        else setState({ phase: 'ready', preview })
      } catch {
        if (!cancelled) setState({ phase: 'invalid' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (submitting || state.phase !== 'ready') return
    setError(null)
    if (password.length < 12) {
      setError('auth.invite.weakPassword')
      return
    }
    if (password !== confirm) {
      setError('auth.invite.passwordMismatch')
      return
    }
    setSubmitting(true)
    try {
      const acceptResponse = await fetch('/api/v1/auth/accept-invite', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      if (!acceptResponse.ok) throw new Error('ACCEPT_FAILED')

      const meResponse = await fetch('/api/v1/me', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      })
      if (!meResponse.ok) throw new Error('AUTH_REQUIRED')
      const me = (await meResponse.json()) as MeSnapshot
      // 会话统一由 /me 的真实权限派生 —— 与登录页保持一致（见 sessionFromMe）。
      setSession(sessionFromMe(me))
      toast.success(translateRef.current('auth.invite.joined'))
      window.setTimeout(() => navigate('/'), 400)
    } catch {
      setSubmitting(false)
      setError('auth.invite.acceptFailedDescription')
      toast.error(translateRef.current('auth.invite.acceptFailed'))
    }
  }

  return (
    <div className="flex min-h-[100dvh] bg-sand-50">
      {/* 左侧品牌面板（与登录页一致） */}
      <div className="relative hidden w-[55%] overflow-hidden bg-pine-950 lg:block">
        <motion.div
          className="absolute inset-0"
          animate={{ y: [0, -8, 0], scale: [1, 1.03, 1] }}
          transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
        >
          <img src="./login-globe.png" alt="" className="h-full w-full object-cover object-bottom opacity-55" />
        </motion.div>
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(180deg, rgba(7,26,21,0.2), rgba(7,26,21,0.85))' }}
        />
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 32px), repeating-linear-gradient(90deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 32px)',
          }}
        />
        <div className="relative z-10 flex h-full flex-col justify-between p-12">
          <motion.div
            className="flex items-center gap-3"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: EASE_EXPO }}
          >
            <img src="./logo-light.svg" alt="Aivoya" className="h-9 w-9" />
            <span className="font-display text-[22px] font-bold text-[#E9F0EA]">Aivoya</span>
            <span className="rounded-full border border-pine-700 px-2.5 py-1 text-micro uppercase text-pine-300">
              Growth OS · v3.2
            </span>
          </motion.div>
          <motion.div
            className="max-w-[560px]"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.12, ease: EASE_EXPO }}
          >
            <p className="text-micro uppercase text-amber-400">Team Invitation</p>
            <h1 className="mt-3 font-display text-display-xl text-[#F2F7F4]">
              {t('auth.invite.heroLineOne')}
              <br />
              {t('auth.invite.heroLineTwo')}
            </h1>
            <p className="mt-4 max-w-[420px] text-body text-[#9DB3A6]">
              {t('auth.invite.heroDescription')}
            </p>
          </motion.div>
        </div>
      </div>

      {/* 右侧卡片 */}
      <div className="flex flex-1 items-center justify-center px-6 py-10 lg:w-[45%] lg:flex-none">
        <motion.div
          className="w-full max-w-[400px]"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1, ease: EASE_EXPO }}
        >
          <div className="flex items-center justify-between gap-4">
            <img src="./logo.svg" alt="Aivoya" className="h-10 w-10" />
            <LanguageToggle compact />
          </div>

          {state.phase === 'loading' && (
            <div className="mt-6 flex items-center gap-2 text-body-sm text-sand-600">
              <Loader2 size={16} className="animate-spin" />
              {t('auth.invite.validating')}
            </div>
          )}

          {state.phase === 'invalid' && (
            <div className="mt-4">
              <h1 className="text-h1 text-sand-900">{t('auth.invite.invalidTitle')}</h1>
              <p className="mt-2 text-body-sm text-sand-600">
                {t('auth.invite.invalidDescription')}
              </p>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="mt-6 inline-flex h-11 items-center justify-center rounded-md border border-sand-300 px-4 text-body-sm font-medium text-sand-700 transition hover:bg-sand-100"
              >
                {t('auth.register.backToLogin')}
              </button>
            </div>
          )}

          {state.phase === 'ready' && (
            <>
              <h1 className="mt-4 text-h1 text-sand-900">{t('auth.invite.title')}</h1>
              <p className="mt-1 text-body-sm text-sand-600">
                {t('auth.invite.invitedPrefix')}<span className="font-medium text-sand-900">{state.preview.tenantName}</span>
                {state.preview.isAdmin && t('auth.invite.adminSuffix')}
              </p>

              <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
                <div>
                  <label className="mb-1 block text-caption font-medium text-sand-600">{t('auth.invite.email')}</label>
                  <input
                    type="email"
                    value={state.preview.email}
                    readOnly
                    aria-label={t('auth.invite.email')}
                    className="h-11 w-full cursor-not-allowed rounded-md border border-sand-300 bg-sand-100 px-3.5 font-mono text-body text-sand-700"
                  />
                </div>

                <div className="relative">
                  <label className="mb-1 block text-caption font-medium text-sand-600">{t('auth.invite.passwordLabel')}</label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('auth.invite.passwordPlaceholder')}
                    aria-label={t('auth.invite.password')}
                    autoComplete="new-password"
                    className={cn(
                      'h-11 w-full rounded-md border bg-white px-3.5 pr-10 text-body text-sand-800 placeholder:text-sand-400 transition-all',
                      'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
                      error ? 'border-danger' : 'border-sand-300',
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute bottom-3 right-3 cursor-pointer text-sand-400 hover:text-sand-600"
                    aria-label={t(showPwd ? 'auth.login.hidePassword' : 'auth.login.showPassword')}
                    tabIndex={-1}
                  >
                    {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>

                <div>
                  <label className="mb-1 block text-caption font-medium text-sand-600">{t('auth.invite.confirmPassword')}</label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder={t('auth.invite.confirmPlaceholder')}
                    aria-label={t('auth.invite.confirmPassword')}
                    autoComplete="new-password"
                    className={cn(
                      'h-11 w-full rounded-md border bg-white px-3.5 text-body text-sand-800 placeholder:text-sand-400 transition-all',
                      'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
                      error ? 'border-danger' : 'border-sand-300',
                    )}
                  />
                </div>

                {error && <p role="alert" className="text-caption text-danger">{t(error)}</p>}

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-pine-800 text-body-sm font-semibold text-white transition hover:bg-pine-700 active:scale-[0.99] disabled:opacity-80"
                >
                  {submitting ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      {t('auth.login.entering')}
                    </>
                  ) : (
                    t('auth.invite.submit')
                  )}
                </button>
              </form>
            </>
          )}
        </motion.div>
      </div>
    </div>
  )
}
