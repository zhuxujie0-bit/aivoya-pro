import { useEffect, useState } from 'react'
import { publicAsset } from '@/lib/public-asset'
import { Outlet, useNavigate } from 'react-router'
import { Loader2, LogOut, ShieldCheck } from 'lucide-react'
import { clearSession, setSession } from '@/lib/team/session'
import { sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { Toaster } from '@/components/ui/sonner'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import '@/i18n/internal-catalog'

/**
 * 运营后台外壳（内部专用）。
 *
 * 与客户端 AppLayout 完全分离：没有客户侧导航、没有增长工作台仪表盘——只有一条顶栏
 * 与控制台内容。进入前用 /me 校验 `system.admin` 权限：未登录或非内部账号一律弹回
 * /admin/login。控制台的数据接口本身也有 system.admin 守卫，这里是同一规则的外壳表达。
 */
export default function AdminConsoleLayout() {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [state, setState] = useState<'checking' | 'ok' | 'denied'>('checking')
  const [operator, setOperator] = useState<{ name: string; email: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
        if (!res.ok) throw new Error('UNAUTH')
        const me = (await res.json()) as MeSnapshot
        if (cancelled) return
        if (!me.permissions?.includes('system.admin')) {
          setState('denied')
          return
        }
        setSession(sessionFromMe(me))
        setOperator({ name: me.user.displayName, email: me.user.email })
        setState('ok')
      } catch {
        if (!cancelled) setState('denied')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (state === 'denied') navigate('/login', { replace: true })
  }, [state, navigate])

  async function logout() {
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' })
    } catch {
      // 忽略登出网络错误——仍清理本地会话并回到内部登录页。
    }
    clearSession()
    navigate('/login', { replace: true })
  }

  if (state !== 'ok') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-sand-50 text-sand-500">
        <Loader2 className="animate-spin" size={20} />
      </div>
    )
  }

  return (
    <div className="min-h-[100dvh] bg-sand-50">
      <header className="flex items-center justify-between border-b border-pine-800 bg-pine-950 px-6 py-3">
        <div className="flex items-center gap-2.5">
          <img src={publicAsset('logo-light.svg')} alt="Aivoya" className="h-7 w-7" />
          <span className="font-display text-body font-bold text-[#E9F0EA]">{t('admin.brand')}</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-pine-700 px-2 py-0.5 text-micro uppercase text-pine-300">
            <ShieldCheck size={11} />
            {t('admin.internalBadge')}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <LanguageToggle compact />
          <span className="hidden text-caption text-pine-200 sm:inline">
            {operator?.name} · {operator?.email}
          </span>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 rounded-md border border-pine-700 px-3 py-1.5 text-caption text-pine-100 transition hover:bg-pine-900"
          >
            <LogOut size={13} />
            {t('admin.logout')}
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[1200px] px-6 py-8">
        <Outlet />
      </main>
      {/* Operator console runs in its own shell (no customer AppLayout), so it needs its own
          toast renderer — without it every 创建/调额度/改套餐 success + validation message is silent. */}
      {/* richColors：sonner 默认的成功/失败提示是近乎无色的浅灰，在这套浅色后台里几乎看不见
          ——铭哥实测反馈「删除失败或是成功右上角的提示太淡了」。richColors 给 success/error
          各自明确的语义底色与描边，closeButton 则让提示可以手动关掉而不必干等它消失。 */}
      <Toaster position="top-right" duration={4000} richColors closeButton />
    </div>
  )
}
