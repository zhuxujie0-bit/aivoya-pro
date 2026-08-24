import { Database, ExternalLink, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge, DesktopSettingsSchema } from '../../../shared/ipc.js'
import type { z } from 'zod'

type DesktopSettings = z.infer<typeof DesktopSettingsSchema>

export function SettingsPage({ bridge, onClose }: { readonly bridge: AivoyaDesktopBridge; readonly onClose: () => void }) {
  const [settings, setSettings] = useState<DesktopSettings>()
  const [confirmation, setConfirmation] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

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

  return <section className="settings-page" aria-labelledby="settings-title">
    <header><div><span className="eyebrow">DESKTOP SETTINGS</span><h2 id="settings-title">设置</h2><p>隐私、通知和本地数据。</p></div><button aria-label="关闭设置" onClick={onClose}><X /></button></header>
    {!settings ? <div className="settings-loading">正在读取设置…</div> : <div className="settings-content">
      <section className="settings-card"><header><ShieldCheck /><div><h3>隐私与体验</h3><p>遥测仅包含计数、状态、耗时和错误码，不包含搜索词或客户信息。</p></div></header>
        <label className="setting-toggle"><div><strong>匿名使用数据</strong><span>帮助改进采集稳定性；可随时关闭。</span></div><input type="checkbox" checked={settings.analyticsEnabled} onChange={(event) => void save({ ...settings, analyticsEnabled: event.target.checked })} /></label>
        <label className="setting-toggle"><div><strong>通知提示音</strong><span>验证、人工接管或任务完成时播放。</span></div><input type="checkbox" checked={settings.notificationSound} onChange={(event) => void save({ ...settings, notificationSound: event.target.checked })} /></label>
        <label className="setting-row"><div><strong>界面语言</strong><span>切换后将在后续版本完整应用。</span></div><select value={settings.locale} onChange={(event) => void save({ ...settings, locale: event.target.value as DesktopSettings['locale'] })}><option value="zh-CN">简体中文</option><option value="en-US">English</option></select></label>
      </section>
      <section className="settings-card"><header><ExternalLink /><div><h3>服务连接</h3><p>生产版连接地址由签名构建固定，无法在客户端修改。</p></div></header>
        <div className="endpoint-row"><span>Aivoya Web</span><code>https://aivoya.szyqai.com</code></div>
        <div className="endpoint-row"><span>Aivoya API</span><code>由发布环境配置</code></div>
      </section>
      <section className="settings-card"><header><Sparkles /><div><h3>AI 数据清洗</h3><p>配置后，每采集到一家企业会自动调用 DeepSeek 规范公司名、生成业务简介并挑出主联系方式。Key 只保存在本机。</p></div></header>
        <label className="delete-confirm"><span>DeepSeek API Key（platform.deepseek.com 创建）</span><input type="password" placeholder="sk-…" value={settings.deepseekApiKey ?? ''} onChange={(event) => void save({ ...settings, deepseekApiKey: event.target.value.trim() || undefined })} /></label>
      </section>
      <section className="settings-card danger-zone"><header><Database /><div><h3>本地采集数据</h3><p>删除任务、候选、字段证据、图片和导入历史；不会删除已导入 Web 的客户。</p></div></header>
        <label className="delete-confirm"><span>输入“删除本地数据”确认</span><input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button disabled={busy || confirmation !== '删除本地数据'} onClick={() => void clear()}><Trash2 />{busy ? '正在删除…' : '永久删除本地数据'}</button>
      </section>
      {message && <p className="settings-message" role="status">{message}</p>}
    </div>}
  </section>
}
