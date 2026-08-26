import { useState, type FormEvent } from 'react'
import type { DesktopAuthBridge, DesktopAuthState } from '../../../shared/ipc.js'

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

  return <main className="login-page">
    <section className="login-story">
      <div className="login-brand"><span>A</span> Aivoya</div>
      <div>
        <span className="eyebrow">LEAD COLLECTOR</span>
        <h1>把公开市场线索，<br />带回你的客户库。</h1>
        <p>可见的 Google / Bing 采集流程，逐条保留来源，确认后再导入 Aivoya。</p>
        <ul className="login-points">
          <li>采集过程在真实浏览器中可见，可随时接管</li>
          <li>每个联系方式都保留来源页面与证据</li>
          <li>人工审核后才写入客户库，不产生脏数据</li>
        </ul>
      </div>
      <small>Windows · macOS</small>
    </section>
    <section className="login-form-wrap">
      <form className="login-form" onSubmit={submit}>
        <div><span className="eyebrow">欢迎回来</span><h2>登录 Aivoya</h2><p>使用你的 Web 端账号继续。</p></div>
        <label>邮箱<input aria-label="邮箱" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label>密码<input aria-label="密码" type="password" autoComplete="current-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        {tenantRequired && <label>企业空间<input aria-label="企业空间" autoComplete="organization" required value={tenantSlug} onChange={(event) => setTenantSlug(event.target.value)} placeholder="例如：aivoya" /></label>}
        <label className="remember-row"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> 在此设备保持登录</label>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="login-button" disabled={pending}>{pending ? '正在登录…' : '登录 Aivoya'}</button>
        <small className="login-security">刷新凭证由系统安全存储加密；密码不会保存在客户端。</small>
      </form>
    </section>
  </main>
}
