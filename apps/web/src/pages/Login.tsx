import { memo, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { ClawCaptcha } from 'playcaptcha'
import 'playcaptcha/clawcaptcha.css'
import {
  Activity, Eye, EyeOff, Loader2, X,
} from 'lucide-react'
import { ACTIVITY_POOL, KPI, fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import { setSession, type WorkspaceSession } from '@/lib/team/session'
import { allFunctionIds, grantableFunctionIds } from '@/lib/team/workspace-access'

const EASE_EXPO = [0.16, 1, 0.3, 1] as [number, number, number, number]

// ClawCaptcha 的 assetBase 默认值是硬编码绝对路径 '/toys/'，会绕过 vite 的 base。
// 本应用用 base: './' 构建（vite.config.ts），产物要能在任意子路径下打开，
// 因此必须由 BASE_URL 推导，否则非根路径部署时 12 张玩具图全部 404——
// 抓娃娃机本体是 CSS 画的，照常显示，只有玩具不出现。
const CAPTCHA_ASSET_BASE = `${import.meta.env.BASE_URL}toys/`

/* ============================== 增长闭环（7 节点 snake 4+3） ============================== */

const LOOP_NODES = ['理解产品', '提炼价值', '发现客户', '生成内容', '发起触达', '统一回复', '数据优化'] as const

const GrowthLoop = memo(function GrowthLoop() {
  const [active, setActive] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // 全周期 5.6s：7 节点 × 800ms，单节点激活过渡 400ms（login.md §Animation）
    const id = window.setInterval(() => setActive((v) => (v + 1) % LOOP_NODES.length), 800)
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
          {LOOP_NODES[i]}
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

/* ============================== 实时动态条 ============================== */

const LiveTicker = memo(function LiveTicker() {
  const [idx, setIdx] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = window.setInterval(() => setIdx((v) => (v + 1) % ACTIVITY_POOL.length), 3000)
    return () => window.clearInterval(id)
  }, [])
  const item = ACTIVITY_POOL[idx]
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex shrink-0 items-center gap-1.5">
        <Activity size={13} className="text-pine-300" />
        <span className="flex items-center gap-1 text-micro uppercase text-[#C9D8CE]">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute h-full w-full animate-ping rounded-full bg-danger opacity-75" />
            <span className="relative h-1.5 w-1.5 rounded-full bg-danger" />
          </span>
          Live
        </span>
      </span>
      <div className="relative h-10 min-w-0 flex-1 overflow-hidden">
        <AnimatePresence mode="popLayout">
          <motion.div
            key={item.id}
            className="absolute inset-0 flex items-center gap-2 whitespace-nowrap"
            initial={{ y: '100%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '-100%', opacity: 0 }}
            transition={{ duration: 0.3, ease: EASE_EXPO }}
          >
            <span className="font-mono text-caption text-pine-300">[{item.time}]</span>
            <span className="truncate text-caption text-[#C9D8CE]">{item.text}</span>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
})

/* ============================== 数据带数字（延迟 400ms count-up 800ms） ============================== */

function BandNumber({ value, format }: { value: number; format: (n: number) => string }) {
  const [v, setV] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t0 = window.setTimeout(() => setV(value), 0)
      return () => window.clearTimeout(t0)
    }
    let raf = 0
    const start = performance.now() + 400
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / 800))
      const e = p >= 1 ? 1 : 1 - Math.pow(2, -10 * p)
      setV(value * e)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <>{format(v)}</>
}

/* ============================== 登录页 ============================== */

export default function Login() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [captchaOpen, setCaptchaOpen] = useState(false)
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  /** 登录成功过渡：logo mark 居中 scale 1→1.2 opacity→0 500ms，随后进入 / */
  const enterWith = (session: WorkspaceSession) => {
    setSession(session)
    setLeaving(true)
    window.setTimeout(() => navigate('/'), 550)
  }

  const authenticate = async (humanVerificationProof?: string) => {
    setLoading(true)
    setError(false)
    setErrorMessage('')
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
      if (!loginResponse.ok) throw new Error('AUTH_INVALID_CREDENTIALS')

      const meResponse = await fetch('/api/v1/me', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      })
      if (!meResponse.ok) throw new Error('AUTH_REQUIRED')
      const current = await meResponse.json() as {
        user: { id: string; email: string; displayName: string }
        membership: { roles: string[] }
      }
      const isAdmin = current.membership.roles.some((role) =>
        role === 'admin' || role === 'tenant_admin' || role.endsWith('_admin'),
      )
      const isBusinessEditor = current.membership.roles.includes('sales')
      enterWith({
        userId: current.user.id,
        email: current.user.email,
        displayName: current.user.displayName,
        role: isAdmin ? 'admin' : 'member',
        functions: isAdmin ? allFunctionIds() : isBusinessEditor ? grantableFunctionIds() : [],
        authMethod: 'password',
      })
    } catch {
      setError(true)
      setErrorMessage('邮箱或密码错误，请重新输入')
      setLoading(false)
      window.setTimeout(() => setError(false), 1800)
    }
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (loading || captchaOpen) return
    if (!email.trim() || !password.trim()) {
      setError(true)
      setErrorMessage('请输入邮箱与密码')
      window.setTimeout(() => setError(false), 1800)
      return
    }
    setError(false)
    setErrorMessage('')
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
      setErrorMessage(error instanceof Error && error.message === 'AUTH_LOGIN_INTENT_REJECTED'
        ? '登录请求未通过，请刷新后重试'
        : '登录服务暂时不可用，请确认认证服务已启动')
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
      setErrorMessage('验证已失效，请重新登录')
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
              让中国制造，
              <br />
              被全球客户看见
            </h1>
            <p className="mt-4 max-w-[420px] text-body text-[#9DB3A6]">
              以产品理解为原点，以 AI Agent 为执行单元，把理解产品、发现客户、生成内容、发起触达、统一回复、数据优化连成智能增长闭环。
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

          {/* 实时动态条 + 数据带 */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.36, ease: EASE_EXPO }}
          >
            <div className="rounded-lg border border-white/[0.06] bg-white/[0.03] px-4 py-1">
              <LiveTicker />
            </div>
            <div className="mt-6 flex items-center">
              {[
                { value: KPI.discovered.value, format: (n: number) => fmtNum(Math.round(n)), label: '累计发现客户' },
                { value: KPI.markets.value, format: (n: number) => `${Math.round(n)}`, label: '国目标市场' },
                { value: KPI.replyRate.value, format: (n: number) => `${n.toFixed(1)}%`, label: '综合回复率' },
              ].map((s, i) => (
                <div key={s.label} className={cn('flex items-center gap-2.5', i > 0 && 'ml-6 border-l border-pine-800 pl-6')}>
                  <span className="font-display text-data-md text-[#E9F0EA]">
                    <BandNumber value={s.value} format={s.format} />
                  </span>
                  <span className="text-caption text-pine-300">{s.label}</span>
                </div>
              ))}
            </div>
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
            <img src="./logo.svg" alt="Aivoya" className="h-10 w-10" />
            <h1 className="mt-4 text-h1 text-sand-900">欢迎回来</h1>
            <p className="mt-1 text-body-sm text-sand-600">登录 Aivoya 增长工作台</p>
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
                aria-label="邮箱"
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
                placeholder="请输入密码"
                aria-label="密码"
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
                aria-label={showPwd ? '隐藏密码' : '显示密码'}
                tabIndex={-1}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </motion.div>
            {error && <p role="alert" className="text-caption text-danger">{errorMessage}</p>}

            <div className="flex items-center justify-between">
              <label className="flex cursor-pointer items-center gap-2 text-body-sm text-sand-600">
                <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                保持登录 30 天（仅限私人设备）
              </label>
              <button
                type="button"
                className="cursor-pointer text-body-sm text-pine-700 hover:text-pine-600"
                tabIndex={-1}
              >
                忘记密码？
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-pine-800 text-body-sm font-semibold text-white transition-all duration-fast hover:bg-pine-700 active:scale-[0.99] disabled:opacity-80"
            >
              {loading ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  正在进入工作台…
                </>
              ) : (
                '登 录'
              )}
            </button>
          </motion.form>

          <motion.p
            className="mt-6 flex flex-col gap-1 text-center text-caption text-sand-500"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.48 }}
          >
            <span>© 2026 宁波引擎数智人工智能有限公司. All rights reserved.</span>
            <span>浙ICP备2026039734号-2</span>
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
              role="dialog"
              aria-modal="true"
              aria-label="请完成人机验证"
              className="relative my-auto w-full max-w-[500px] rounded-xl border border-sand-200 bg-white p-4 shadow-2xl sm:p-6"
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
                aria-label="取消验证"
              >
                <X size={18} />
              </button>
              <ClawCaptcha
                title="请完成人机验证"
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
