import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowRight, Eye, EyeOff, Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { RegistrationError, registerAccount } from '@/lib/team/account-registry'
import { registeredAccountSession, setSession } from '@/lib/team/session'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const inputClass = (invalid: boolean) =>
  cn(
    'h-11 w-full rounded-md border bg-white px-3.5 text-body text-sand-800 placeholder:text-sand-400 transition-all duration-fast',
    'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
    invalid ? 'border-danger' : 'border-sand-300',
  )

/** 自助注册页：新企业创建自己的工作台，注册人成为该工作台管理员。 */
export default function Register() {
  const navigate = useNavigate()
  const [company, setCompany] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (loading) return
    setError(null)
    setLoading(true)
    try {
      const account = registerAccount({ company, displayName, email, password, confirmPassword: confirm })
      setSession(registeredAccountSession(account))
      navigate('/')
    } catch (err) {
      setError(err instanceof RegistrationError ? err.message : '注册失败，请稍后重试')
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-sand-50 px-6 py-10">
      <motion.div
        className="w-full max-w-[420px]"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: EASE }}
      >
        <div className="mb-6">
          <img src="./logo.svg" alt="Aivoya" className="h-10 w-10" />
          <h1 className="mt-4 text-h1 text-sand-900">创建企业账号</h1>
          <p className="mt-1 text-body-sm text-sand-600">免费开始，几步搭建你的增长工作台</p>
        </div>

        <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <Sparkles size={16} className="mt-0.5 shrink-0 text-amber-500" />
          <p className="text-caption text-sand-600">
            注册后你将成为该工作台的<span className="font-semibold text-sand-800">管理员</span>，可邀请团队并分配功能权限。
          </p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3" aria-label="注册表单">
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">公司名称</label>
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="宁波精成汽车部件有限公司"
              aria-label="公司名称"
              className={inputClass(false)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">你的姓名</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="张睿"
              aria-label="姓名"
              className={inputClass(false)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">工作邮箱</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              aria-label="工作邮箱"
              autoComplete="email"
              className={cn(inputClass(false), 'font-mono')}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">密码</label>
            <div className="relative">
              <input
                type={showPwd ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 8 位"
                aria-label="密码"
                autoComplete="new-password"
                className={cn(inputClass(false), 'pr-10')}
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
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">确认密码</label>
            <input
              type={showPwd ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="再次输入密码"
              aria-label="确认密码"
              autoComplete="new-password"
              className={inputClass(false)}
            />
          </div>

          {error && <p className="text-caption text-danger" role="alert">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-pine-800 text-body-sm font-semibold text-white transition-all duration-fast hover:bg-pine-700 active:scale-[0.99] disabled:opacity-80"
          >
            {loading ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                正在创建工作台…
              </>
            ) : (
              <>
                创建账号
                <ArrowRight size={15} />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-body-sm text-sand-600">
          已有账号？
          <Link to="/login" className="ml-1 cursor-pointer font-medium text-pine-700 hover:text-pine-600">
            返回登录
          </Link>
        </p>
      </motion.div>
    </div>
  )
}
