import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, Linkedin, Loader2, LogIn, Search, ShieldCheck, Users } from 'lucide-react'
import type { AivoyaDesktopBridge, LinkedInDecisionMaker, LinkedInTarget } from '../../../../shared/ipc.js'
import './linkedin.css'
import { useT } from '../../../i18n/use-locale.js'

type Notice = { readonly tone: 'success' | 'error' | 'info', readonly message: string }

/**
 * 领英决策人挖掘页。
 *
 * 对线索池里「已带公司领英主页链接 + 有官网域名」的线索，进公司 People 页只读抓取负责人，
 * 按目标岗位（采购/买手/Sourcing/Sales Manager/分店经理）筛选，并按北美格式推导（未验证）邮箱。
 *
 * 用的是用户自己在本机浏览器里登录的领英会话；全程只读，不发消息、不加好友。
 * 右侧显示同一个原生浏览器，用户可在其中登录领英、旁观挖掘过程。
 */
export function LinkedInPage({ bridge }: { readonly bridge: AivoyaDesktopBridge }) {
  const t = useT()
  const slotRef = useRef<HTMLDivElement>(null)
  const [targets, setTargets] = useState<readonly LinkedInTarget[]>([])
  const [makers, setMakers] = useState<readonly LinkedInDecisionMaker[]>([])
  const [busy, setBusy] = useState(false)
  const [mining, setMining] = useState<string>()
  const [notice, setNotice] = useState<Notice>()

  // 把同一个原生浏览器视图钉到右侧槽位；离开本页时归零隐藏。不经采集编排，避免误启动排队任务。
  useEffect(() => {
    const element = slotRef.current
    const show = bridge.browser?.showStandalone
    if (!element || !show) return
    const report = () => {
      const bounds = element.getBoundingClientRect()
      void show({ x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) })
    }
    const observer = new ResizeObserver(report)
    observer.observe(element)
    window.addEventListener('resize', report)
    report()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      void show({ x: 0, y: 0, width: 0, height: 0 })
    }
  }, [bridge])

  const refresh = useCallback(async () => {
    try {
      const [targetList, makerList, status] = await Promise.all([
        bridge.linkedin?.targets() ?? Promise.resolve({ targets: [] }),
        bridge.linkedin?.decisionMakers() ?? Promise.resolve({ decisionMakers: [] }),
        bridge.linkedin?.status() ?? Promise.resolve({ browserBusy: false }),
      ])
      setTargets(targetList.targets)
      setMakers(makerList.decisionMakers)
      setBusy(status.browserBusy)
    } catch { /* 读取失败保留当前视图，下次刷新恢复 */ }
  }, [bridge])

  useEffect(() => { void refresh() }, [refresh])

  const mine = useCallback(async (candidateId: string) => {
    if (!bridge.linkedin?.mine) return
    setMining(candidateId)
    setNotice(undefined)
    try {
      const result = await bridge.linkedin.mine({ candidateId })
      setNotice(
        result.status === 'ok' ? { tone: 'success', message: t('li.mineDone', { n: result.decisionMakers.length, people: result.peopleFound }) }
        : result.status === 'login_required' ? { tone: 'error', message: t('li.loginRequired') }
        : result.status === 'challenge' ? { tone: 'error', message: t('li.challenge') }
        : result.status === 'browser_busy' ? { tone: 'error', message: t('li.browserBusy') }
        : result.status === 'not_mineable' ? { tone: 'error', message: t('li.notMineable') }
        : { tone: 'error', message: t('li.mineFailed') },
      )
      await refresh()
    } catch {
      setNotice({ tone: 'error', message: t('li.mineFailed') })
    } finally {
      setMining(undefined)
    }
  }, [bridge, refresh, t])

  const nameFor = (candidateId: string): string =>
    targets.find((target) => target.candidateId === candidateId)?.displayName ?? candidateId
  const makersByCandidate = new Map<string, LinkedInDecisionMaker[]>()
  for (const maker of makers) {
    const list = makersByCandidate.get(maker.candidateId) ?? []
    list.push(maker)
    makersByCandidate.set(maker.candidateId, list)
  }

  return <section className="li-page li-mine">
    <div className="li-mine-panel">
      <header className="panel-header">
        <div>
          <span className="eyebrow">LINKEDIN</span>
          <h1>{t('li.dmTitle')}</h1>
          <p className="li-sub">{t('li.dmSub')}</p>
        </div>
      </header>

      <div className="li-readonly-note"><ShieldCheck size={14} /><span>{t('li.readonlyNote')}</span></div>
      <div className="li-actions">
        <button type="button" className="li-login" onClick={() => void bridge.linkedin?.openLogin?.()}>
          <LogIn size={14} /> {t('li.loginBtn')}
        </button>
      </div>
      {busy && <div className="li-banner error"><AlertTriangle size={14} /><span>{t('li.busyWarn')}</span></div>}
      {notice && <div className={`li-banner ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
        <span>{notice.message}</span>
      </div>}

      <h2 className="li-section-title"><Search size={14} /> {t('li.targetsTitle')}</h2>
      {targets.length === 0 ? <p className="li-empty">{t('li.noTargets')}</p> : <ul className="li-target-list">
        {targets.map((target) => <li key={target.candidateId} className="li-target">
          <div className="li-target-main">
            <strong>{target.displayName}</strong>
            <small>{target.domain}{target.minedCount > 0 ? ` · ${t('li.minedCount', { n: target.minedCount })}` : ''}</small>
          </div>
          <button type="button" className="li-mine-btn" disabled={busy || Boolean(mining)} onClick={() => void mine(target.candidateId)}>
            {mining === target.candidateId ? <><Loader2 size={13} className="spin" /> {t('li.mining')}</> : <><Users size={13} /> {t('li.mineBtn')}</>}
          </button>
        </li>)}
      </ul>}

      <h2 className="li-section-title"><Users size={14} /> {t('li.resultsTitle')}</h2>
      {makers.length === 0 ? <p className="li-empty">{t('li.dmNoResults')}</p> : <div className="li-results">
        {[...makersByCandidate.entries()].map(([candidateId, list]) => <div key={candidateId} className="li-result-group">
          <div className="li-result-company">{nameFor(candidateId)}</div>
          {list.map((maker) => <div key={maker.id} className="li-dm">
            <div className="li-dm-head">
              <strong>{maker.name}</strong>
              <span className="li-dm-role">{maker.roleLabel}</span>
              {maker.linkedinProfileUrl && <a className="li-dm-link" href={maker.linkedinProfileUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={11} /> {t('li.openProfile')}
              </a>}
            </div>
            {maker.title && <div className="li-dm-title">{maker.title}</div>}
            {(() => {
              // 确认不可投递的推导邮箱没有价值，隐藏；其余按 可投递 > 全收域 > 未验证 排序展示。
              const rank: Record<string, number> = { valid: 0, catch_all: 1, unknown: 2, invalid: 3 }
              const shown = maker.emails.filter((email) => email.status !== 'invalid')
                .slice().sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))
              if (shown.length === 0) return <div className="li-dm-emails li-none">{t('li.noValidEmail')}</div>
              return <div className="li-dm-emails">
                {shown.map((email) => <span key={email.address} className={`li-email st-${email.status}`}>
                  <code>{email.address}</code>
                  <em className="li-st">{t(`li.st.${email.status}` as 'li.st.valid')}</em>
                </span>)}
              </div>
            })()}
          </div>)}
        </div>)}
      </div>}
    </div>

    <div className="li-mine-browser">
      <header className="browser-chrome"><div className="chrome-address"><Linkedin size={12} /> www.linkedin.com</div></header>
      <div ref={slotRef} className="browser-native-slot" aria-label={t('li.visibleBrowser')} />
    </div>
  </section>
}
