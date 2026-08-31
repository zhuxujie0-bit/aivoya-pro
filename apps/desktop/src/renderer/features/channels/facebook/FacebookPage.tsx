import { useState } from 'react'
import { Facebook, Loader2, Search } from 'lucide-react'
import { ChannelNotConnectedError, searchFacebookLeads, type FacebookLeadDraft, type FacebookSearchQuery } from './api.js'
import './facebook.css'

const typeTabs: ReadonlyArray<{ readonly value: FacebookSearchQuery['type']; readonly label: string }> = [
  { value: 'page', label: '公共主页' },
  { value: 'group', label: '小组' },
  { value: 'advertiser', label: '广告主' },
]

// Facebook 获客页：搜索公共主页/小组/广告主，提取公开联系方式。当前渠道未接入，仅提供界面壳。
export function FacebookPage() {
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
        setNotice('Facebook 渠道尚未接入，后续版本将支持公共主页/小组/广告库采集')
      } else {
        setNotice('搜索失败，请稍后重试')
      }
    } finally {
      setSearching(false)
    }
  }

  return <section className="fb-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">FACEBOOK</span>
        <h1>Facebook 获客</h1>
        <p className="fb-sub">搜索公共主页、小组和广告主，提取公开联系方式</p>
      </div>
      <span className="fb-badge">未连接</span>
    </header>
    <div className="fb-body">
      <div className="fb-search-card">
        <div className="fb-tabs" role="tablist" aria-label="搜索类型">
          {typeTabs.map((tab) => <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={type === tab.value}
            className={type === tab.value ? 'active' : ''}
            onClick={() => setType(tab.value)}
          >{tab.label}</button>)}
        </div>
        <div className="fb-fields">
          <label className="fb-field">
            <span>关键词</span>
            <input
              type="text"
              value={keyword}
              placeholder="如：咖啡设备、外贸出口"
              onChange={(event) => setKeyword(event.target.value)}
            />
          </label>
          <label className="fb-field">
            <span>国家/地区</span>
            <input
              type="text"
              value={region}
              placeholder="如：美国、德国"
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
            开始搜索
          </button>
        </div>
      </div>

      {notice && <div className="fb-notice" role="status">{notice}</div>}

      <div className="fb-table" role="table" aria-label="Facebook 线索列表">
        <div className="fb-row fb-head" role="row">
          <span>名称</span><span>类别</span><span>地区</span><span>公开邮箱</span><span>电话</span><span>网站</span><span>操作</span>
        </div>
        {leads.length === 0 && <div className="fb-empty">
          <span className="fb-empty-ic"><Facebook size={22} /></span>
          <p>搜索公共主页、小组和广告主，提取公开联系方式</p>
        </div>}
        {leads.map((lead) => <div className="fb-row" role="row" key={`${lead.name}-${lead.location}`}>
          <span className="fb-name">{lead.name}</span>
          <span>{lead.category}</span>
          <span>{lead.location}</span>
          <span>{lead.email ?? '—'}</span>
          <span>{lead.phone ?? '—'}</span>
          <span>{lead.website ?? '—'}</span>
          <span><button type="button" className="fb-import-btn" disabled>汇入线索池</button></span>
        </div>)}
      </div>

      <p className="fb-note">仅采集商家主动公开的联系信息。</p>
    </div>
  </section>
}
