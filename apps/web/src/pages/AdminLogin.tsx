import { useState } from 'react'
import { publicAsset } from '@/lib/public-asset'
import { loginFailureKey, loginResponseError } from '@/lib/team/login-errors'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Eye, EyeOff, Loader2, ShieldCheck, X } from 'lucide-react'
import { ClawCaptcha } from 'playcaptcha'
import 'playcaptcha/clawcaptcha.css'
import { cn } from '@/lib/utils'
import { clearSession, setSession } from '@/lib/team/session'
import { sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import { originalText } from '@/i18n/types'
import '@/i18n/internal-catalog'

// 与客户登录页同源的理由：ClawCaptcha 默认把 assetBase 写死成绝对路径 '/toys/'，
// 会绕过 vite 的 base，而内部应用同样以相对 base 构建、可能部署在子路径下。
// 不用 import.meta.env.BASE_URL：Vite 把相对 base 归一成 ./，内部后台在 /system/internal/ 下
// 会解析到不存在的目录，玩偶与目标图全部破图。原因详见 lib/public-asset.ts。
const CAPTCHA_ASSET_BASE = publicAsset('toys/')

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
  const [captchaOpen, setCaptchaOpen] = useState(false)
  const [challengeId, setChallengeId] = useState<string | null>(null)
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
      // remember 固定 false：既不签发长会话，也让服务端的人机验证策略照常生效
      // （challengeRequiredForDevicePosture 就是 `!remember`）。此前这里传 true，
      // 恰恰**跳过**了客户端必须完成的人机验证——守着全部客户账目的后台，认证强度
      // 反而低于它所保护的产品本身。
      const intent = await fetch('/api/v1/auth/login-intent', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), remember: false }),
      })
      if (!intent.ok) throw new Error('UNAVAILABLE')
      const challenge = (await intent.json()) as { challengeRequired: boolean, challengeId?: string }
      if (challenge.challengeRequired) {
        // 真的把验证做完，而不是像以前那样报一句"请去别处验证"就把人挡在门外。
        if (!challenge.challengeId) throw new Error('UNAVAILABLE')
        setChallengeId(challenge.challengeId)
        setCaptchaOpen(true)
        setLoading(false)
        return
      }
      await authenticate()
    } catch (err) {
      failWith(err)
    }
  }

  /**
   * 提交到**内部专用**登录端点。权限校验在服务端、写 Cookie 之前完成：不是内部账号就在同一次
   * 请求里撤销会话并返回 401，浏览器自始至终没拿到过可用令牌。所以这里不再需要"先登录、
   * 再查 /me、发现不对再调 logout"那套前端补救——那套做法中间存在一个真实可用的会话窗口。
   */
  async function authenticate(humanVerificationProof?: string) {
    setLoading(true)
    try {
      const login = await fetch('/api/v1/auth/internal/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          remember: false,
          ...(humanVerificationProof ? { humanVerificationProof } : {}),
        }),
      })
      if (!login.ok) throw await loginResponseError(login, 'login')

      const meRes = await fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      if (!meRes.ok) throw await loginResponseError(meRes, 'workspace')
      setSession(sessionFromMe((await meRes.json()) as MeSnapshot))
      navigate('/billing', { replace: true })
    } catch (err) {
      clearSession()
      failWith(err)
    }
  }

  async function completeHumanVerification() {
    if (!challengeId || loading) return
    setLoading(true)
    try {
      const verification = await fetch('/api/v1/auth/human-verification', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), challengeId }),
      })
      if (!verification.ok) throw new Error('VERIFICATION_EXPIRED')
      const { proof } = (await verification.json()) as { proof: string }
      setCaptchaOpen(false)
      setChallengeId(null)
      await authenticate(proof)
    } catch {
      setCaptchaOpen(false)
      setChallengeId(null)
      setError('cx-auth.failure.operatorChallenge')
      setLoading(false)
    }
  }

  function failWith(err: unknown) {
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
          <img src={publicAsset('logo-light.svg')} alt="Aivoya" className="h-8 w-8" />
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

      {/* 人机验证弹窗。内部入口以前只是提示"请去别处验证"，等于把这道关卡从内部登录上摘掉了；
          现在与客户登录走同一套 ClawCaptcha 流程，验证通过再提交凭据。 */}
      {captchaOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-pine-950/80 px-6">
          <div className="relative rounded-2xl bg-sand-50 p-4 shadow-2xl">
            <button
              type="button"
              onClick={() => { setCaptchaOpen(false); setChallengeId(null) }}
              className="absolute right-3 top-3 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-sand-100 text-sand-600 transition-colors hover:bg-sand-200 hover:text-sand-900"
              aria-label={t('auth.login.cancelVerification')}
            >
              <X size={18} />
            </button>
            <ClawCaptcha
              title={t('auth.login.verificationTitle')}
              assetBase={CAPTCHA_ASSET_BASE}
              onVerify={completeHumanVerification}
            />
          </div>
        </div>
      )}
    </div>
  )
}
