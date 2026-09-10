import { useState } from 'react'
import { Facebook, Loader2, Search } from 'lucide-react'
import { ChannelNotConnectedError, searchFacebookLeads, type FacebookLeadDraft, type FacebookSearchQuery } from './api.js'
import './facebook.css'
import type { MessageKey } from '../../../i18n/messages.zh.js'
import { useT } from '../../../i18n/use-locale.js'

const typeTabs: ReadonlyArray<{ readonly value: FacebookSearchQuery['type']; readonly labelKey: MessageKey }> = [
  { value: 'page', labelKey: 'fb.type.page' },
  { value: 'group', labelKey: 'fb.type.group' },
  { value: 'advertiser', labelKey: 'fb.type.advertiser' },
]

// Facebook 获客页：搜索公共主页/小组/广告主，提取公开联系方式。当前渠道未接入，仅提供界面壳。
export function FacebookPage() {
  const t = useT()
  const [type, setType] = useState<FacebookSearchQuery['type']>('page')
  const [keyword, setKeyword] = useState('')
  const [region, setRegion] = useState('')
  const [searching, setSearching] = useState(false)
  const [leads, setLeads] = useState<readonly FacebookLeadDraft[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  const onSearch = async () => {
    setSearching(true)
    setNotice(null)
    try {
      setLeads(await searchFacebookLeads({ type, keyword: keyword.trim(), region: region.trim() }))
    } catch (error) {
      setLeads([])
      if (error instanceof ChannelNotConnectedError) {
        setNotice(t('fb.notWired'))
      } else {
        setNotice(t('ch.searchFailed'))
      }
    } finally {
      setSearching(false)
    }
  }

  return <section className="fb-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">FACEBOOK</span>
        <h1>{t('fb.title')}</h1>
        <p className="fb-sub">{t('fb.sub')}</p>
      </div>
      <span className="fb-badge">{t('ch.notConnected')}</span>
    </header>
    <div className="fb-body">
      <div className="fb-search-card">
        <div className="fb-tabs" role="tablist" aria-label={t('fb.tabsLabel')}>
          {typeTabs.map((tab) => <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={type === tab.value}
            className={type === tab.value ? 'active' : ''}
            onClick={() => setType(tab.value)}
          >{t(tab.labelKey)}</button>)}
        </div>
        <div className="fb-fields">
          <label className="fb-field">
            <span>{t('fb.keyword')}</span>
            <input
              type="text"
              value={keyword}
              placeholder={t('fb.keywordPlaceholder')}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </label>
          <label className="fb-field">
            <span>{t('fb.country')}</span>
            <input
              type="text"
              value={region}
              placeholder={t('fb.countryPlaceholder')}
              onChange={(event) => setRegion(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="fb-search-btn"
            disabled={searching || keyword.trim().length === 0}
            onClick={() => void onSearch()}
          >
            {searching ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
            {t('fb.startSearch')}
          </button>
        </div>
      </div>

      {notice && <div className="fb-notice" role="status">{notice}</div>}

      <div className="fb-table" role="table" aria-label={t('fb.tableLabel')}>
        <div className="fb-row fb-head" role="row">
          <span>{t('fb.col.name')}</span><span>{t('fb.col.category')}</span><span>{t('fb.col.region')}</span><span>{t('fb.col.email')}</span><span>{t('fb.col.phone')}</span><span>{t('fb.col.site')}</span><span>{t('fb.col.actions')}</span>
        </div>
        {leads.length === 0 && <div className="fb-empty">
          <span className="fb-empty-ic"><Facebook size={22} /></span>
          <p>{t('fb.sub')}</p>
        </div>}
        {leads.map((lead) => <div className="fb-row" role="row" key={`${lead.name}-${lead.location}`}>
          <span className="fb-name">{lead.name}</span>
          <span>{lead.category}</span>
          <span>{lead.location}</span>
          <span>{lead.email ?? '—'}</span>
          <span>{lead.phone ?? '—'}</span>
          <span>{lead.website ?? '—'}</span>
          <span><button type="button" className="fb-import-btn" disabled>{t('ch.toPool')}</button></span>
        </div>)}
      </div>

      <p className="fb-note">{t('fb.note')}</p>
    </div>
  </section>
}
