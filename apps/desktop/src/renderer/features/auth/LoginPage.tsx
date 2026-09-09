import { useState, type FormEvent } from 'react'
import { Building2, Globe, LoaderCircle, Lock, Sparkles, Upload, User } from 'lucide-react'
import type { DesktopAuthBridge, DesktopAuthState } from '../../../shared/ipc.js'
import './login.css'
import { BrandLogo } from '../../BrandLogo.js'
import { useT } from '../../i18n/use-locale.js'
import type { Translate } from '../../i18n/i18n.js'
import type { MessageKey } from '../../i18n/messages.zh.js'
import { AUTH_MESSAGE_CODES } from '../../../shared/ipc.js'

export interface LoginPageProps {
  readonly auth: DesktopAuthBridge
  readonly onSignedIn?: (state: DesktopAuthState) => void
}


// 主进程按错误码分类，文案由界面决定——否则切英文时会冒出中文错误。
// 码的清单是共享的（shared/ipc.ts），与 loginFailure() 同源，新增码不会在这里静默漏掉。
function authMessage(code: string, t: Translate): string | undefined {
  return (AUTH_MESSAGE_CODES as readonly string[]).includes(code) ? t(`auth.${code}` as MessageKey) : undefined
}

export function LoginPage({ auth, onSignedIn }: LoginPageProps) {
  const t = useT()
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
        // 主进程给的 message 是中文兜底；界面优先按错误码取本地化文案，
        // 这样切到英文时错误提示不会突然冒出一句中文。
        setError(authMessage(result.code, t) ?? t('auth.AUTH_FAILED'))
      }
    } catch {
      setError(t('login.unavailable'))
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
          <h1>{t('login.headline')}<br />{t('login.headline2')}</h1>
          <div className="lb-slogan">{t('login.slogan')}</div>
          <div className="lb-points">
            <div className="lb-point">
              <span className="lb-pt-ic"><Globe size={17} /></span>
              {t('login.bullet1')}
            </div>
            <div className="lb-point">
              <span className="lb-pt-ic"><Sparkles size={17} /></span>
              {t('login.bullet2')}
            </div>
            <div className="lb-point">
              <span className="lb-pt-ic"><Upload size={17} /></span>
              {t('login.bullet3')}
            </div>
          </div>
        </div>
        <div className="lb-copy">© 2026 Aivoya · SZYQAI. All rights reserved.</div>
      </div>
      <div className="lb-ver">v2.2.0 macOS</div>
    </section>
    <section className="login-panel">
      <form className="login-card" onSubmit={submit}>
        <h2>{t('login.welcome')}</h2>
        <div className="lc-sub">{t('login.sub')}</div>
        <div className="lg-field">
          <label htmlFor="lg-account">{t('login.account')}</label>
          <div className="lg-input">
            <User size={15} />
            <input id="lg-account" aria-label={t('login.email')} type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
        </div>
        <div className="lg-field">
          <label htmlFor="lg-password">{t('login.password')}</label>
          <div className="lg-input">
            <Lock size={15} />
            <input id="lg-password" aria-label={t('login.password')} type="password" autoComplete="current-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
        </div>
        {tenantRequired && (
          <div className="lg-field">
            <label htmlFor="lg-tenant">{t('login.tenant')}</label>
            <div className="lg-input">
              <Building2 size={15} />
              <input id="lg-tenant" aria-label={t('login.tenant')} autoComplete="organization" required value={tenantSlug} onChange={(event) => setTenantSlug(event.target.value)} placeholder={t('imp.tenantPlaceholder')} />
            </div>
          </div>
        )}
        <div className="lg-row">
          <label className="lg-remember"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />{t('login.remember')}</label>
          <span className="lg-forgot">{t('login.forgot')}</span>
        </div>
        {error && <div className="lg-error" role="alert">{error}</div>}
        <button className="btn-login" type="submit" disabled={pending}>
          {pending ? <><LoaderCircle size={16} className="spin" />{t('login.signingIn')}</> : t('login.submit')}
        </button>
        <div className="lg-signup">{t('login.noAccount')}<b>{t('login.contactAdmin')}</b></div>
      </form>
      <div className="lg-terms">{t('login.termsPrefix')}<a>{t('login.terms')}</a>{t('login.termsAnd')}<a>{t('login.privacy')}</a></div>
    </section>
  </main>
}
