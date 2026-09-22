import { memo, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { ClawCaptcha } from 'playcaptcha'
import 'playcaptcha/clawcaptcha.css'
import {
  Eye, EyeOff, Loader2, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import { setSession, type WorkspaceSession } from '@/lib/team/session'
import { sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { loginFailureKey, loginResponseError } from '@/lib/team/login-errors'
import { workspaceSnapshotFrom } from '@/lib/team/login-snapshot'
import { HelpDialog } from '@/components/shared/HelpDialog'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import { originalText, type TranslationKey } from '@/i18n/types'

const EASE_EXPO = [0.16, 1, 0.3, 1] as [number, number, number, number]

// ClawCaptcha 的 assetBase 默认值是硬编码绝对路径 '/toys/'，会绕过 vite 的 base。
// 本应用用 base: './' 构建（vite.config.ts），产物要能在任意子路径下打开，
// 因此必须由 BASE_URL 推导，否则非根路径部署时 12 张玩具图全部 404——
// 抓娃娃机本体是 CSS 画的，照常显示，只有玩具不出现。
const CAPTCHA_ASSET_BASE = `${import.meta.env.BASE_URL}toys/`

/* ============================== 增长闭环（7 节点 snake 4+3） ============================== */

const LOOP_NODE_KEYS: readonly TranslationKey[] = [
  'auth.login.loop.understandProduct',
  'auth.login.loop.distillValue',
  'auth.login.loop.findCustomers',
  'auth.login.loop.generateContent',
  'auth.login.loop.startOutreach',
  'auth.login.loop.unifiedReplies',
  'auth.login.loop.optimizeData',
]

const COPYRIGHT_NOTICE = originalText('© 2026 宁波引擎数智人工智能有限公司. All rights reserved.')
const ICP_FILING = originalText('浙ICP备2026039734号-2')

const GrowthLoop = memo(function GrowthLoop() {
  const { t } = useLanguage()
  const [active, setActive] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // 全周期 5.6s：7 节点 × 800ms，单节点激活过渡 400ms（login.md §Animation）
    const id = window.setInterval(() => setActive((v) => (v + 1) % LOOP_NODE_KEYS.length), 800)
    return () => window.clearInterval(id)
  }, [])

  const node = (i: number) => {
    const on = i === active
    return (
      <span key={i} className="flex shrink-0 items-center gap-1.5">
        <span
          className="h-2.5 w-2.5 rounded-full transition-all duration-500"
          style={{
            backgroundColor: on ? '#D98E2B' : '#327058',
            boxShadow: on ? '0 0 12px rgba(217,142,43,0.6)' : 'none',
          }}
        />
        <span
          className="whitespace-nowrap text-caption transition-colors duration-500"
          style={{ color: on ? '#F4D5A0' : '#9DB3A6' }}
        >
          {t(LOOP_NODE_KEYS[i])}
        </span>
      </span>
    )
  }

  const connector = (from: number) => {
    const on = from === active
    return (
      <svg key={`c-${from}`} className="h-[2px] min-w-3 flex-1" aria-hidden>
        <line
          x1="0" y1="1" x2="100%" y2="1"
          stroke={on ? '#D98E2B' : '#1B4638'}
          strokeWidth="1.5"
          strokeDasharray="4 4"
          className={on ? 'animate-dash' : undefined}
        />
      </svg>
    )
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* 上排：0→1→2→3 */}
      <div className="flex items-center gap-2">
        {[0, 1, 2, 3].map((i) => [node(i), i < 3 ? connector(i) : null])}
      </div>
      {/* 右缘回绕虚线（3→4） */}
      <div className="flex justify-end pr-[2%]">
        <svg width="2" height="14" aria-hidden>
          <line
            x1="1" y1="0" x2="1" y2="14"
            stroke={active === 3 ? '#D98E2B' : '#1B4638'}
            strokeWidth="1.5"
            strokeDasharray="3 3"
            className={active === 3 ? 'animate-dash' : undefined}
          />
        </svg>
      </div>
      {/* 下排（snake 反向）：6←5←4 */}
      <div className="flex flex-row-reverse items-center gap-2">
        {[4, 5, 6].map((i) => [node(i), i < 6 ? connector(i) : null])}
      </div>
    </div>
  )
})

/* ============================== 登录页 ============================== */

export default function Login() {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState(false)
  const [errorMessageKey, setErrorMessageKey] = useState<TranslationKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [captchaOpen, setCaptchaOpen] = useState(false)
  const captchaHostRef = useRef<HTMLDivElement>(null)
  /**
   * ClawCaptcha 把键盘处理挂在它自己那个 tabIndex=0 的元素上。弹窗打开时没有任何东西
   * 拿到焦点，键盘事件仍然落在背后的登录表单里——用户必须先用鼠标点一下验证框才能用
   * 键盘。弹窗一出现就把焦点送进去，这既是模态框本来就该有的行为，也让纯键盘可用。
   */
  useEffect(() => {
    if (!captchaOpen) return
    let frame = 0
    const focusWidget = (attempt: number) => {
      const host = captchaHostRef.current
      const widget = host?.querySelector<HTMLElement>('[tabindex="0"]')
      if (widget) { widget.focus(); return }
      // 弹窗有入场动画，首帧可能还没挂上；再试几帧，失败就退回聚焦对话框本身。
      if (attempt < 10) frame = requestAnimationFrame(() => focusWidget(attempt + 1))
      else host?.focus()
    }
    focusWidget(0)
    return () => { if (frame) cancelAnimationFrame(frame) }
  }, [captchaOpen])
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  /** 登录成功过渡：logo mark 居中 scale 1→1.2 opacity→0 500ms，随后进入目标页。 */
  const enterWith = (session: WorkspaceSession, destination = '/') => {
    setSession(session)
    setLeaving(true)
    window.setTimeout(() => navigate(destination), 550)
  }

  const authenticate = async (humanVerificationProof?: string) => {
    setLoading(true)
    setError(false)
    setErrorMessageKey(null)
    try {
      const loginResponse = await fetch('/api/v1/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          remember,
          ...(humanVerificationProof ? { humanVerificationProof } : {}),
        }),
      })
      if (!loginResponse.ok) throw await loginResponseError(loginResponse, 'login')

      // 登录响应里已经带回工作区快照时就不再多跑一趟 /me。
      // 登录链路是三个**串行**请求，而真实网络下每趟约 1 秒（跨境 RTT 占大头），
      // 省掉一整趟，用户从「验证通过」到「看见工作台」的等待就短掉约四分之一。
      //
      // 回落分支必须留着：部署期间前后端版本可能不一致（旧后端仍返回 204 空响应），
      // 少了它，登录会在新前端 + 旧后端的组合下直接失败。
      let current = await workspaceSnapshotFrom(loginResponse)
      if (!current) {
        const meResponse = await fetch('/api/v1/me', {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        })
        if (!meResponse.ok) throw await loginResponseError(meResponse, 'workspace')
        current = await meResponse.json() as MeSnapshot
      }
      // 会话（角色 + 已授权功能）统一由 /me 的真实权限派生 — 见 sessionFromMe。
      //
      // 这个入口一律进客户工作台，不按权限分流。此处原本是
      // `current.permissions?.includes('system.admin') ? '/admin/billing' : '/'`
      // （winstonsu 2026-09-08，意图是「内部运营账号直达运营后台」）。运营后台后来拆成了
      // **独立应用**（src/InternalApp.tsx，部署在 /system/internal/），客户应用里已经没有
      // /admin/* 这组路由了——那行分流于是指向一个不存在的地址，运营主账号一登录就落在
      // 「找不到这个页面」上，连客户工作台都进不去。实测复现于 2026-09-22 生产环境。
      //
      // 内部后台有自己的入口（/system/internal/#/login），AdminConsoleLayout 与各数据接口
      // 也各自校验 system.admin，所以这里不分流既不削弱权限边界，也不影响内部同事进后台。
      enterWith(sessionFromMe(current), '/')
    } catch (failure) {
      setError(true)
      setErrorMessageKey(loginFailureKey(failure))
      setLoading(false)
    }
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (loading || captchaOpen) return
    if (!email.trim() || !password.trim()) {
      setError(true)
      setErrorMessageKey('auth.login.credentialsRequired')
      window.setTimeout(() => setError(false), 1800)
      return
    }
    setError(false)
    setErrorMessageKey(null)
    setLoading(true)
    try {
      const intentResponse = await fetch('/api/v1/auth/login-intent', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), remember }),
      })
      if (!intentResponse.ok) {
        if (intentResponse.status >= 500) throw new Error('AUTH_LOGIN_UNAVAILABLE')
        throw new Error('AUTH_LOGIN_INTENT_REJECTED')
      }
      const intent = await intentResponse.json() as {
        challengeRequired: boolean
        challengeId?: string
      }
      if (intent.challengeRequired) {
        if (!intent.challengeId) throw new Error('AUTH_LOGIN_UNAVAILABLE')
        setChallengeId(intent.challengeId)
        setCaptchaOpen(true)
        setLoading(false)
        return
      }
      await authenticate()
    } catch (error) {
      setError(true)
      setErrorMessageKey(error instanceof Error && error.message === 'AUTH_LOGIN_INTENT_REJECTED'
        ? 'auth.login.requestRejected'
        : 'auth.login.serviceUnavailable')
      setLoading(false)
    }
  }

  const completeHumanVerification = async () => {
    if (!challengeId || loading) return
    setLoading(true)
    try {
      const verificationResponse = await fetch('/api/v1/auth/human-verification', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), challengeId }),
      })
      if (!verificationResponse.ok) throw new Error('AUTH_HUMAN_VERIFICATION_INVALID')
      const { proof } = await verificationResponse.json() as { proof: string }
      setCaptchaOpen(false)
      setChallengeId(null)
      await authenticate(proof)
    } catch {
      setCaptchaOpen(false)
      setChallengeId(null)
      setError(true)
      setErrorMessageKey('auth.login.verificationExpired')
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] bg-sand-50">
      {/* ============ 左侧品牌面板（55%，≥1024px 显示） ============ */}
      <div className="relative hidden w-[55%] overflow-hidden bg-pine-950 lg:block">
        {/* 背景地球：呼吸浮动 y ±8px 6s + scale 1→1.03 12s 交替 */}
        <motion.div
          className="absolute inset-0"
          animate={{ y: [0, -8, 0], scale: [1, 1.03, 1] }}
          transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
        >
          <img
            src="./login-globe.png"
            alt=""
            className="h-full w-full object-cover object-bottom opacity-55"
          />
        </motion.div>
        {/* 渐变罩 */}
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(180deg, rgba(7,26,21,0.2), rgba(7,26,21,0.85))' }}
        />
        {/* 1px 网格纹理 */}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 32px), repeating-linear-gradient(90deg, rgba(255,255,255,0.03) 0 1px, transparent 1px 32px)',
          }}
        />

        <div className="relative z-10 flex h-full flex-col justify-between p-12">
          {/* 品牌区 */}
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

          {/* 主张区 */}
          <motion.div
            className="max-w-[560px]"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.12, ease: EASE_EXPO }}
          >
            <p className="text-micro uppercase text-amber-400">AI-Driven Global Growth OS</p>
            <h1 className="mt-3 font-display text-display-xl text-[#F2F7F4]">
              {t('auth.login.heroLineOne')}
              <br />
              {t('auth.login.heroLineTwo')}
            </h1>
            <p className="mt-4 max-w-[420px] text-body text-[#9DB3A6]">
              {t('auth.login.heroDescription')}
            </p>
            {/* 增长闭环动画 */}
            <motion.div
              className="mt-8 max-w-[520px]"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.28, ease: EASE_EXPO }}
            >
              <GrowthLoop />
            </motion.div>
          </motion.div>

        </div>
      </div>

      {/* ============ 右侧登录卡（45% / 移动端全宽） ============ */}
      <div className="flex flex-1 items-center justify-center px-6 py-10 lg:w-[45%] lg:flex-none">
        <motion.div
          className="w-full max-w-[400px]"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.15, ease: EASE_EXPO }}
        >
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2, ease: EASE_EXPO }}
          >
            <div className="flex items-center justify-between gap-4">
              <img src="./logo.svg" alt="Aivoya" className="h-10 w-10" />
              <LanguageToggle compact />
            </div>
            <h1 className="mt-4 text-h1 text-sand-900">{t('auth.login.welcome')}</h1>
            <p className="mt-1 text-body-sm text-sand-600">{t('auth.login.subtitle')}</p>
          </motion.div>

          {/* 表单 */}
          <motion.form
            onSubmit={submit}
            autoComplete="on"
            className="mt-6 flex flex-col gap-3"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.36, ease: EASE_EXPO }}
          >
            <motion.div animate={error ? { x: [0, -6, 6, -6, 6, 0] } : { x: 0 }} transition={{ duration: 0.3 }}>
              <input
                id="email"
                name="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                aria-label={t('auth.login.email')}
                autoComplete="username"
                className={cn(
                  'h-11 w-full rounded-md border bg-white px-3.5 text-body text-sand-800 placeholder:text-sand-400 transition-all duration-fast',
                  'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
                  error ? 'border-danger' : 'border-sand-300',
                )}
              />
            </motion.div>
            <motion.div
              className="relative"
              animate={error ? { x: [0, -6, 6, -6, 6, 0] } : { x: 0 }}
              transition={{ duration: 0.3 }}
            >
              <input
                id="current-password"
                name="password"
                type={showPwd ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.login.passwordPlaceholder')}
                aria-label={t('auth.login.password')}
                autoComplete="current-password"
                className={cn(
                  'h-11 w-full rounded-md border bg-white px-3.5 pr-10 text-body text-sand-800 placeholder:text-sand-400 transition-all duration-fast',
                  'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
                  error ? 'border-danger' : 'border-sand-300',
                )}
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-sand-400 hover:text-sand-600"
                aria-label={t(showPwd ? 'auth.login.hidePassword' : 'auth.login.showPassword')}
                tabIndex={-1}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </motion.div>
            {error && errorMessageKey && <p role="alert" className="text-caption text-danger">{t(errorMessageKey)}</p>}

            <div className="flex items-center justify-between">
              <label className="flex cursor-pointer items-center gap-2 text-body-sm text-sand-600">
                <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                {t('auth.login.remember')}
              </label>
              <HelpDialog recovery />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-pine-800 text-body-sm font-semibold text-white transition-all duration-fast hover:bg-pine-700 active:scale-[0.99] disabled:opacity-80"
            >
              {loading ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  {t('auth.login.entering')}
                </>
              ) : (
                t('auth.login.submit')
              )}
            </button>
          </motion.form>

          <motion.p
            className="mt-6 flex flex-col gap-1 text-center text-caption text-sand-500"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.48 }}
          >
            <span>{COPYRIGHT_NOTICE}</span>
            <span>{ICP_FILING}</span>
          </motion.p>
        </motion.div>
      </div>

      {/* 人机验证：由服务器按设备信任与失败风险决定；验证通过前不发送密码 */}
      <AnimatePresence>
        {captchaOpen && (
          <motion.div
            className="fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-pine-950/70 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.div
              ref={captchaHostRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={t('auth.login.verificationTitle')}
              className="relative my-auto w-full max-w-[500px] rounded-xl border border-sand-200 bg-white p-4 shadow-2xl outline-none sm:p-6"
              initial={{ y: 18, scale: 0.98 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 18, scale: 0.98 }}
              transition={{ duration: 0.2, ease: EASE_EXPO }}
            >
              <button
                type="button"
                onClick={() => {
                  setCaptchaOpen(false)
                  setChallengeId(null)
                }}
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 登录成功过渡层 */}
      <AnimatePresence>
        {leaving && (
          <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center bg-pine-950"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            <motion.img
              src="./logo-light.svg"
              alt="Aivoya"
              className="h-16 w-16"
              initial={{ scale: 1, opacity: 1 }}
              animate={{ scale: 1.2, opacity: 0 }}
              transition={{ duration: 0.5, ease: EASE_EXPO }}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
