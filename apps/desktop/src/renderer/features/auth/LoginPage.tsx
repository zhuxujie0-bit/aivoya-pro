import { useState, type FormEvent } from 'react'
import { Building2, Globe, LoaderCircle, Lock, Sparkles, Upload, User } from 'lucide-react'
import type { DesktopAuthBridge, DesktopAuthState } from '../../../shared/ipc.js'
import './login.css'
import { BrandLogo } from '../../BrandLogo.js'

export interface LoginPageProps {
  readonly auth: DesktopAuthBridge
  readonly onSignedIn?: (state: DesktopAuthState) => void
}

export function LoginPage({ auth, onSignedIn }: LoginPageProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [tenantSlug, setTenantSlug] = useState('')
  const [tenantRequired, setTenantRequired] = useState(false)
  const [remember, setRemember] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError(undefined)
    try {
      const result = await auth.login({
        email,
        password,
        remember,
        ...(tenantSlug.trim() ? { tenantSlug } : {}),
      })
      if (result.ok) {
        onSignedIn?.(result.state)
      } else {
        if (result.code === 'AUTH_TENANT_REQUIRED') setTenantRequired(true)
        setError(result.message)
      }
    } catch {
      setError('暂时无法连接 Aivoya，请稍后再试。')
    } finally {
      setPassword('')
      setPending(false)
    }
  }

  return <main className="login-view">
    <section className="lb-brand">
      <div className="lb-noise" />
      <div className="lb-inner">
        <div className="lb-logo-row">
          <BrandLogo className="lb-logo" variant="light" />
          <div>
            <div className="lb-logo-name">Aivoya</div>
            <div className="lb-logo-sub">LEAD COLLECTOR</div>
          </div>
        </div>
        <div className="lb-hero">
          <div className="lb-kicker">DESKTOP CLIENT</div>
          <h1>看得见的采集，<br />信得过的线索。</h1>
          <div className="lb-slogan">GROWTH OS · 外贸增长操作系统</div>
          <div className="lb-points">
            <div className="lb-point">
              <span className="lb-pt-ic"><Globe size={17} /></span>
              可见浏览器采集，每一步都在你眼前执行
            </div>
            <div className="lb-point">
              <span className="lb-pt-ic"><Sparkles size={17} /></span>
              AI 数据清洗，规范公司名并挑出主联系方式
            </div>
            <div className="lb-point">
              <span className="lb-pt-ic"><Upload size={17} /></span>
              一键汇入线索池，与 Aivoya Web 无缝同步
            </div>
          </div>
        </div>
        <div className="lb-copy">© 2026 Aivoya · SZYQAI. All rights reserved.</div>
      </div>
      <div className="lb-ver">v2.2.0 macOS</div>
    </section>
    <section className="login-panel">
      <form className="login-card" onSubmit={submit}>
        <h2>欢迎回来</h2>
        <div className="lc-sub">登录 Aivoya Lead Collector 桌面端</div>
        <div className="lg-field">
          <label htmlFor="lg-account">账号</label>
          <div className="lg-input">
            <User size={15} />
            <input id="lg-account" aria-label="邮箱" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
        </div>
        <div className="lg-field">
          <label htmlFor="lg-password">密码</label>
          <div className="lg-input">
            <Lock size={15} />
            <input id="lg-password" aria-label="密码" type="password" autoComplete="current-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
        </div>
        {tenantRequired && (
          <div className="lg-field">
            <label htmlFor="lg-tenant">企业空间</label>
            <div className="lg-input">
              <Building2 size={15} />
              <input id="lg-tenant" aria-label="企业空间" autoComplete="organization" required value={tenantSlug} onChange={(event) => setTenantSlug(event.target.value)} placeholder="例如：aivoya" />
            </div>
          </div>
        )}
        <div className="lg-row">
          <label className="lg-remember"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />记住我</label>
          <span className="lg-forgot">忘记密码？</span>
        </div>
        {error && <div className="lg-error" role="alert">{error}</div>}
        <button className="btn-login" type="submit" disabled={pending}>
          {pending ? <><LoaderCircle size={16} className="spin" />正在登录…</> : '登录 Aivoya'}
        </button>
        <div className="lg-signup">还没有账号？<b>联系管理员开通</b></div>
      </form>
      <div className="lg-terms">登录即代表同意<a>《服务协议》</a>与<a>《隐私政策》</a></div>
    </section>
  </main>
}
