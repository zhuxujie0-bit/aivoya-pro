import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import type { InvitePreview } from '@aivoya/contracts/auth/invites'
import { cn } from '@/lib/utils'
import { setSession } from '@/lib/team/session'
import { sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'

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
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''

  const [state, setState] = useState<LoadState>({ phase: 'loading' })
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError] = useState('')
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
    setError('')
    if (password.length < 12) {
      setError('密码至少 12 位。')
      return
    }
    if (password !== confirm) {
      setError('两次输入的密码不一致。')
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
      toast.success('已加入团队，正在进入工作台…')
      window.setTimeout(() => navigate('/'), 400)
    } catch {
      setSubmitting(false)
      setError('设置密码失败，邀请可能已过期，请联系管理员重新发送邀请。')
      toast.error('接受邀请失败')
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
              加入团队，
              <br />
              一起把中国制造带向全球
            </h1>
            <p className="mt-4 max-w-[420px] text-body text-[#9DB3A6]">
              设置好你的登录密码即可进入 Aivoya 增长工作台，与同事协作发现客户、生成内容、发起触达。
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
          <img src="./logo.svg" alt="Aivoya" className="h-10 w-10" />

          {state.phase === 'loading' && (
            <div className="mt-6 flex items-center gap-2 text-body-sm text-sand-600">
              <Loader2 size={16} className="animate-spin" />
              正在验证邀请…
            </div>
          )}

          {state.phase === 'invalid' && (
            <div className="mt-4">
              <h1 className="text-h1 text-sand-900">邀请无效或已过期</h1>
              <p className="mt-2 text-body-sm text-sand-600">
                此邀请链接不可用，可能已被撤销或已超过有效期。请联系你的管理员重新发送邀请。
              </p>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="mt-6 inline-flex h-11 items-center justify-center rounded-md border border-sand-300 px-4 text-body-sm font-medium text-sand-700 transition hover:bg-sand-100"
              >
                返回登录
              </button>
            </div>
          )}

          {state.phase === 'ready' && (
            <>
              <h1 className="mt-4 text-h1 text-sand-900">设置密码，加入团队</h1>
              <p className="mt-1 text-body-sm text-sand-600">
                你受邀加入 <span className="font-medium text-sand-900">{state.preview.tenantName}</span>
                {state.preview.isAdmin && '（管理员）'}
              </p>

              <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
                <div>
                  <label className="mb-1 block text-caption font-medium text-sand-600">登录邮箱</label>
                  <input
                    type="email"
                    value={state.preview.email}
                    readOnly
                    aria-label="登录邮箱"
                    className="h-11 w-full cursor-not-allowed rounded-md border border-sand-300 bg-sand-100 px-3.5 font-mono text-body text-sand-700"
                  />
                </div>

                <div className="relative">
                  <label className="mb-1 block text-caption font-medium text-sand-600">设置密码（至少 12 位）</label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 12 位"
                    aria-label="设置密码"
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
                    aria-label={showPwd ? '隐藏密码' : '显示密码'}
                    tabIndex={-1}
                  >
                    {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>

                <div>
                  <label className="mb-1 block text-caption font-medium text-sand-600">确认密码</label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="再次输入密码"
                    aria-label="确认密码"
                    autoComplete="new-password"
                    className={cn(
                      'h-11 w-full rounded-md border bg-white px-3.5 text-body text-sand-800 placeholder:text-sand-400 transition-all',
                      'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
                      error ? 'border-danger' : 'border-sand-300',
                    )}
                  />
                </div>

                {error && <p role="alert" className="text-caption text-danger">{error}</p>}

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-pine-800 text-body-sm font-semibold text-white transition hover:bg-pine-700 active:scale-[0.99] disabled:opacity-80"
                >
                  {submitting ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      正在进入工作台…
                    </>
                  ) : (
                    '设置密码并登录'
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
