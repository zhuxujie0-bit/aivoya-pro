import { Database, ExternalLink, LogOut, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge, DesktopSettingsSchema } from '../../../shared/ipc.js'
import type { z } from 'zod'
import './settings.css'

type DesktopSettings = z.infer<typeof DesktopSettingsSchema>

const SETTING_TABS = [
  { id: 'setPrivacy', label: '隐私与体验' },
  { id: 'setService', label: '服务连接' },
  { id: 'setAi', label: 'AI 数据清洗' },
  { id: 'setLocalData', label: '本地数据' },
] as const

function Toggle({ checked, label, onChange }: { readonly checked: boolean; readonly label: string; readonly onChange: (next: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)} />
}

export function SettingsPage({ bridge, onClose, accountEmail, onLogout }: { readonly bridge: AivoyaDesktopBridge; readonly onClose: () => void; readonly accountEmail?: string; readonly onLogout?: () => void }) {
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
    try { setSettings(await bridge.settings.save(next)); setMessage('设置已保存。') }
    catch { setMessage('设置保存失败，请重试。') }
  }

  const clear = async () => {
    if (confirmation !== '删除本地数据') return
    setBusy(true); setMessage(undefined)
    try {
      const result = await bridge.settings.clearData({ confirmation: '删除本地数据' })
      setConfirmation('')
      setMessage(`已删除 ${result.deletedTasks} 个本地采集任务。Aivoya Web 数据未受影响。`)
    } catch { setMessage('本地数据未能完整删除，请关闭正在运行的任务后重试。') }
    finally { setBusy(false) }
  }

  const jumpTo = (id: string) => {
    setActiveTab(id)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return <section className="settings-overlay" aria-labelledby="settings-title">
    <header className="settings-head">
      <div>
        <h2 id="settings-title">设置</h2>
        <p className="ph-sub">隐私、通知和本地数据</p>
      </div>
      <button className="settings-close" aria-label="关闭设置" onClick={onClose}><X /></button>
    </header>
    {!settings ? <div className="settings-loading">正在读取设置…</div> : <div className="settings-wrap">
      <nav className="set-tabs" aria-label="设置分组">
        {SETTING_TABS.map((tab) => <button key={tab.id} className={`set-tab${activeTab === tab.id ? ' active' : ''}`} onClick={() => jumpTo(tab.id)}>{tab.label}</button>)}
      </nav>
      <div className="set-cards">
        <section className="set-card" id="setPrivacy">
          <header className="set-card-head">
            <div className="sch-ic"><ShieldCheck /></div>
            <div><h3>隐私与体验</h3><p>遥测仅包含计数、状态、耗时和错误码，不包含搜索词或客户信息。</p></div>
          </header>
          <div className="set-row">
            <div><div className="sr-name">匿名使用数据</div><div className="sr-desc">帮助改进采集稳定性；可随时关闭。</div></div>
            <Toggle checked={settings.analyticsEnabled} label="匿名使用数据" onChange={(checked) => void save({ ...settings, analyticsEnabled: checked })} />
          </div>
          <div className="set-row">
            <div><div className="sr-name">通知提示音</div><div className="sr-desc">验证、人工接管或任务完成时播放。</div></div>
            <Toggle checked={settings.notificationSound} label="通知提示音" onChange={(checked) => void save({ ...settings, notificationSound: checked })} />
          </div>
          <div className="set-row">
            <div><div className="sr-name">界面语言</div><div className="sr-desc">切换后将在后续版本完整应用。</div></div>
            <select className="lang-select" value={settings.locale} onChange={(event) => void save({ ...settings, locale: event.target.value as DesktopSettings['locale'] })}>
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </select>
          </div>
        </section>
        <section className="set-card" id="setService">
          <header className="set-card-head">
            <div className="sch-ic"><ExternalLink /></div>
            <div><h3>服务连接</h3><p>生产版连接地址由签名构建固定，无法在客户端修改。</p></div>
          </header>
          <div className="set-row">
            <div className="sr-name">Aivoya Web</div>
            <div className="sr-val">https://aivoya.szyqai.com</div>
          </div>
          <div className="set-row">
            <div className="sr-name">Aivoya API</div>
            <div className="sr-val">由发布环境配置</div>
          </div>
          {accountEmail && onLogout && <div className="set-row">
            <div><div className="sr-name">当前账号</div><div className="sr-desc">{accountEmail}</div></div>
            <button type="button" className="logout-btn" onClick={onLogout}><LogOut />退出登录</button>
          </div>}
        </section>
        <section className="set-card" id="setAi">
          <header className="set-card-head">
            <div className="sch-ic"><Sparkles /></div>
            <div><h3>AI 数据清洗</h3><p>配置后，每采集到一家企业会自动调用 DeepSeek 规范公司名、生成业务简介并挑出主联系方式。Key 只保存在本机。</p></div>
          </header>
          <div className="set-row set-row-column">
            <div className="sr-name">DeepSeek API Key（platform.deepseek.com 创建）</div>
            <input className="api-key-input" type="password" placeholder="sk-…" value={settings.deepseekApiKey ?? ''} onChange={(event) => void save({ ...settings, deepseekApiKey: event.target.value.trim() || undefined })} />
          </div>
        </section>
        <section className="set-card danger-zone" id="setLocalData">
          <header className="set-card-head">
            <div className="sch-ic"><Database /></div>
            <div><h3>本地采集数据</h3><p>删除任务、候选、字段证据、图片和导入历史；不会删除已导入 Web 的客户。</p></div>
          </header>
          <label className="danger-confirm"><span className="sr-name">输入“删除本地数据”确认</span><input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
          <button className="danger-delete" disabled={busy || confirmation !== '删除本地数据'} onClick={() => void clear()}><Trash2 />{busy ? '正在删除…' : '永久删除本地数据'}</button>
        </section>
        {message && <p className="settings-message" role="status">{message}</p>}
      </div>
    </div>}
  </section>
}
