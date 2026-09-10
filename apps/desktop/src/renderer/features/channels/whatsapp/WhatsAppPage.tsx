import { useState } from 'react'
import { AlertTriangle, MessageCircle, Search, ShieldCheck, UserPlus } from 'lucide-react'
import {
  ChannelNotConnectedError,
  collectWhatsAppGroupLeads,
  filterWhatsAppNumbers,
  type WhatsAppGroupLead,
  type WhatsAppNumberFilterResult,
} from './api.js'
import './whatsapp.css'
import type { MessageKey } from '../../../i18n/messages.zh.js'
import { useT } from '../../../i18n/use-locale.js'

type WhatsAppMode = 'group' | 'filter'

const MODES: ReadonlyArray<{ readonly id: WhatsAppMode; readonly labelKey: MessageKey }> = [
  { id: 'group', labelKey: 'wa.tab.group' },
  { id: 'filter', labelKey: 'wa.tab.filter' },
]

const EMPTY_HINTS: Record<WhatsAppMode, string> = {
  group: 'wa.hint.group',
  filter: 'wa.hint.filter',
}

type WhatsAppRow = WhatsAppGroupLead | (WhatsAppNumberFilterResult & { readonly name?: undefined; readonly sourceGroup?: undefined })

// WhatsApp 获客页（壳）：群组采集 / 号码过滤两种模式，后端尚未接入，提交后展示未连接提示。
export function WhatsAppPage() {
  const t = useT()
  const [mode, setMode] = useState<WhatsAppMode>('group')
  const [keyword, setKeyword] = useState('')
  const [inviteLink, setInviteLink] = useState('')
  const [countryCode, setCountryCode] = useState('+61')
  const [segment, setSegment] = useState('')
  const [rows, setRows] = useState<readonly WhatsAppRow[]>([])
  const [notice, setNotice] = useState<string>()

  const submit = async () => {
    setNotice(undefined)
    try {
      if (mode === 'group') {
        setRows(await collectWhatsAppGroupLeads({ keyword: keyword.trim(), inviteLink: inviteLink.trim() }))
      } else {
        setRows(await filterWhatsAppNumbers({ countryCode: countryCode.trim(), segment: segment.trim(), count: 200 }))
      }
    } catch (error) {
      if (error instanceof ChannelNotConnectedError) {
        setRows([])
        setNotice(t('wa.notWired'))
      } else {
        throw error
      }
    }
  }

  return <section className="wa-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">WHATSAPP</span>
        <h1>{t('wa.title')}</h1>
        <p className="wa-sub">{t('wa.sub')}</p>
      </div>
      <span className="wa-badge"><i />{t('ch.notConnected')}</span>
    </header>
    <div className="wa-body">
      <div className="wa-risk" role="note">
        <AlertTriangle size={15} />
        <p>{t('wa.risk')}</p>
      </div>

      <div className="wa-tabs" role="tablist" aria-label={t('wa.tabsLabel')}>
        {MODES.map(({ id, labelKey }) => <button
          key={id}
          type="button"
          role="tab"
          aria-selected={mode === id}
          className={`wa-tab${mode === id ? ' active' : ''}`}
          onClick={() => { setMode(id); setNotice(undefined) }}
        >{t(labelKey)}</button>)}
      </div>

      <div className="wa-form">
        {mode === 'group' ? <>
          <label className="wa-field">
            <span>{t('wa.industryKeyword')}</span>
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={t('wa.keywordPlaceholder')}
            />
          </label>
          <label className="wa-field">
            <span>{t('wa.inviteLink')}</span>
            <input
              value={inviteLink}
              onChange={(event) => setInviteLink(event.target.value)}
              placeholder={t('wa.invitePlaceholder')}
            />
          </label>
          <button type="button" className="wa-primary" onClick={() => void submit()}>
            <Search size={15} /> {t('wa.startCollect')}
          </button>
        </> : <>
          <label className="wa-field">
            <span>{t('wa.countryCode')}</span>
            <input
              value={countryCode}
              onChange={(event) => setCountryCode(event.target.value)}
              placeholder={t('wa.codePlaceholder')}
            />
          </label>
          <label className="wa-field">
            <span>{t('wa.range')}</span>
            <input
              value={segment}
              onChange={(event) => setSegment(event.target.value)}
              placeholder={t('wa.rangePlaceholder')}
            />
          </label>
          <button type="button" className="wa-primary" onClick={() => void submit()}>
            <ShieldCheck size={15} /> {t('wa.startFilter')}
          </button>
        </>}
      </div>

      {notice && <div className="wa-notice" role="status">
        <AlertTriangle size={14} />
        <p>{notice}</p>
      </div>}

      <div className="wa-table" role="table" aria-label={t('wa.tableLabel')}>
        <div className="wa-row wa-head" role="row">
          <span>{t('wa.col.number')}</span><span>{t('wa.col.name')}</span><span>{t('wa.col.group')}</span><span>{t('wa.col.status')}</span><span>{t('wa.col.actions')}</span>
        </div>
        {rows.length === 0 && <div className="wa-empty">
          <span className="wa-empty-ic"><MessageCircle size={22} /></span>
          <p>{EMPTY_HINTS[mode]}</p>
        </div>}
        {rows.map((row) => <div className="wa-row" role="row" key={row.phone}>
          <span className="wa-phone">{row.phone}</span>
          <span>{row.name ?? '—'}</span>
          <span>{row.sourceGroup ?? '—'}</span>
          <span>
            <span className={`wa-pill ${row.status === 'registered' ? 'green' : 'gray'}`}>
              <i />{row.status === 'registered' ? t('wa.registered') : t('wa.unregistered')}
            </span>
          </span>
          <span>
            <button type="button" className="wa-action" disabled title={t('wa.availableLater')}>
              <UserPlus size={13} /> {t('wa.addToPool')}
            </button>
          </span>
        </div>)}
      </div>
    </div>
  </section>
}
