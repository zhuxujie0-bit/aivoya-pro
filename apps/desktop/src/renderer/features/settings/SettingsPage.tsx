import { Database, ExternalLink, LogOut, ShieldCheck, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge, DesktopSettingsSchema } from '../../../shared/ipc.js'
import type { z } from 'zod'
import './settings.css'
import { useT } from '../../i18n/use-locale.js'
import { CLEAR_DATA_PHRASES } from '../../../shared/ipc.js'

type DesktopSettings = z.infer<typeof DesktopSettingsSchema>

const SETTING_TABS = [
  { id: 'setPrivacy', labelKey: 'settings.tab.privacy' },
  { id: 'setService', labelKey: 'settings.tab.service' },
  { id: 'setLocalData', labelKey: 'settings.tab.localData' },
] as const

function Toggle({ checked, label, onChange }: { readonly checked: boolean; readonly label: string; readonly onChange: (next: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)} />
}

export function SettingsPage({ bridge, onClose, accountEmail, onLogout, onLocaleChange }: {
  readonly bridge: AivoyaDesktopBridge
  readonly onClose: () => void
  readonly accountEmail?: string
  readonly onLogout?: () => void
  /** 改语言后立即通知外层切 Context——不需要重启，也不必等下次读设置。 */
  readonly onLocaleChange?: (locale: DesktopSettings['locale']) => void
}) {
  const t = useT()
  const [settings, setSettings] = useState<DesktopSettings>()
  const [confirmation, setConfirmation] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<string>(SETTING_TABS[0].id)

  useEffect(() => { void bridge.settings.get().then(setSettings) }, [bridge])

  // 设置页是全屏覆盖层，原生的采集浏览器视图会盖住它——打开期间先收起。
  useEffect(() => {
    void bridge.browser.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    return () => { window.dispatchEvent(new Event('resize')) }
  }, [bridge])

  const save = async (next: DesktopSettings) => {
    setSettings(next)
    try { setSettings(await bridge.settings.save(next)); setMessage(t('settings.saved')) }
    catch { setMessage(t('settings.saveFailed')) }
  }

  const clear = async () => {
    if (confirmation !== t('settings.localData.phrase')) return
    setBusy(true); setMessage(undefined)
    try {
      const result = await bridge.settings.clearData({ confirmation: t('settings.localData.phrase') as (typeof CLEAR_DATA_PHRASES)[number] })
      setConfirmation('')
      setMessage(t('settings.localData.done', { n: result.deletedTasks }))
    } catch { setMessage(t('settings.localData.failed')) }
    finally { setBusy(false) }
  }

  const jumpTo = (id: string) => {
    setActiveTab(id)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return <section className="settings-overlay" aria-labelledby="settings-title">
    <header className="settings-head">
      <div>
        <h2 id="settings-title">{t('settings.title')}</h2>
        <p className="ph-sub">{t('settings.sub')}</p>
      </div>
      <button className="settings-close" aria-label={t('settings.close')} onClick={onClose}><X /></button>
    </header>
    {!settings ? <div className="settings-loading">{t('settings.loading')}</div> : <div className="settings-wrap">
      <nav className="set-tabs" aria-label={t('settings.tabsLabel')}>
        {SETTING_TABS.map((tab) => <button key={tab.id} className={`set-tab${activeTab === tab.id ? ' active' : ''}`} onClick={() => jumpTo(tab.id)}>{t(tab.labelKey)}</button>)}
      </nav>
      <div className="set-cards">
        <section className="set-card" id="setPrivacy">
          <header className="set-card-head">
            <div className="sch-ic"><ShieldCheck /></div>
            <div><h3>{t('settings.tab.privacy')}</h3><p>{t('settings.privacy.desc')}</p></div>
          </header>
          <div className="set-row">
            <div><div className="sr-name">{t('settings.analytics.name')}</div><div className="sr-desc">{t('settings.analytics.desc')}</div></div>
            <Toggle checked={settings.analyticsEnabled} label={t('settings.analytics.name')} onChange={(checked) => void save({ ...settings, analyticsEnabled: checked })} />
          </div>
          <div className="set-row">
            <div><div className="sr-name">{t('settings.sound.name')}</div><div className="sr-desc">{t('settings.sound.desc')}</div></div>
            <Toggle checked={settings.notificationSound} label={t('settings.sound.name')} onChange={(checked) => void save({ ...settings, notificationSound: checked })} />
          </div>
          <div className="set-row">
            <div><div className="sr-name">{t('settings.language.name')}</div><div className="sr-desc">{t('settings.language.desc')}</div></div>
            <select className="lang-select" value={settings.locale} onChange={(event) => {
              const locale = event.target.value as DesktopSettings['locale']
              onLocaleChange?.(locale)
              void save({ ...settings, locale })
            }}>
              <option value="zh-CN">{t('settings.language.zh')}</option>
              <option value="en-US">English</option>
            </select>
          </div>
        </section>
        <section className="set-card" id="setService">
          <header className="set-card-head">
            <div className="sch-ic"><ExternalLink /></div>
            <div><h3>{t('settings.tab.service')}</h3><p>{t('settings.service.desc')}</p></div>
          </header>
          <div className="set-row">
            <div className="sr-name">Aivoya Web</div>
            <div className="sr-val">https://aivoya.szyqai.com</div>
          </div>
          <div className="set-row">
            <div className="sr-name">Aivoya API</div>
            <div className="sr-val">{t('settings.service.fromEnv')}</div>
          </div>
          {accountEmail && onLogout && <div className="set-row">
            <div><div className="sr-name">{t('settings.account')}</div><div className="sr-desc">{accountEmail}</div></div>
            <button type="button" className="logout-btn" onClick={onLogout}><LogOut />{t('settings.logout')}</button>
          </div>}
        </section>
        <section className="set-card danger-zone" id="setLocalData">
          <header className="set-card-head">
            <div className="sch-ic"><Database /></div>
            <div><h3>{t('settings.localData.title')}</h3><p>{t('settings.localData.desc')}</p></div>
          </header>
          <label className="danger-confirm"><span className="sr-name">{t('settings.localData.confirmLabel', { phrase: t('settings.localData.phrase') })}</span><input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
          <button className="danger-delete" disabled={busy || confirmation !== t('settings.localData.phrase')} onClick={() => void clear()}><Trash2 />{busy ? t('settings.localData.deleting') : t('settings.localData.delete')}</button>
        </section>
        {message && <p className="settings-message" role="status">{message}</p>}
      </div>
    </div>}
  </section>
}
