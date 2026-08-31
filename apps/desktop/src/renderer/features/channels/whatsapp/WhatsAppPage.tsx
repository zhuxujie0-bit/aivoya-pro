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

type WhatsAppMode = 'group' | 'filter'

const MODES: ReadonlyArray<{ readonly id: WhatsAppMode; readonly label: string }> = [
  { id: 'group', label: '群组采集' },
  { id: 'filter', label: '号码过滤' },
]

const EMPTY_HINTS: Record<WhatsAppMode, string> = {
  group: '输入行业关键词或群邀请链接，点击「开始采集」后，这里会列出群成员线索。',
  filter: '输入国家区号和号段，点击「开始过滤」后，这里会列出已注册 WhatsApp 的号码。',
}

type WhatsAppRow = WhatsAppGroupLead | (WhatsAppNumberFilterResult & { readonly name?: undefined; readonly sourceGroup?: undefined })

// WhatsApp 获客页（壳）：群组采集 / 号码过滤两种模式，后端尚未接入，提交后展示未连接提示。
export function WhatsAppPage() {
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
        setNotice('WhatsApp 渠道尚未接入，后续版本将连接本地 WhatsApp 会话（扫码登录）。')
      } else {
        throw error
      }
    }
  }

  return <section className="wa-page">
    <header className="panel-header">
      <div>
        <span className="eyebrow">WHATSAPP</span>
        <h1>WhatsApp 获客</h1>
        <p className="wa-sub">群组采集 · 号码过滤 · 群发前请确认合规与账号安全</p>
      </div>
      <span className="wa-badge"><i />未连接</span>
    </header>
    <div className="wa-body">
      <div className="wa-risk" role="note">
        <AlertTriangle size={15} />
        <p>风险提示：通过 WhatsApp 协议方式群发消息存在封号风险，正式接入后将内置发送限流与风险提示，请谨慎控制频率与内容。</p>
      </div>

      <div className="wa-tabs" role="tablist" aria-label="获客模式">
        {MODES.map(({ id, label }) => <button
          key={id}
          type="button"
          role="tab"
          aria-selected={mode === id}
          className={`wa-tab${mode === id ? ' active' : ''}`}
          onClick={() => { setMode(id); setNotice(undefined) }}
        >{label}</button>)}
      </div>

      <div className="wa-form">
        {mode === 'group' ? <>
          <label className="wa-field">
            <span>行业关键词</span>
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="如：澳洲建材批发，查找相关行业群"
            />
          </label>
          <label className="wa-field">
            <span>群邀请链接</span>
            <input
              value={inviteLink}
              onChange={(event) => setInviteLink(event.target.value)}
              placeholder="https://chat.whatsapp.com/…（可选，直达目标群）"
            />
          </label>
          <button type="button" className="wa-primary" onClick={() => void submit()}>
            <Search size={15} /> 开始采集
          </button>
        </> : <>
          <label className="wa-field">
            <span>国家区号</span>
            <input
              value={countryCode}
              onChange={(event) => setCountryCode(event.target.value)}
              placeholder="如 +61"
            />
          </label>
          <label className="wa-field">
            <span>号段 / 数量</span>
            <input
              value={segment}
              onChange={(event) => setSegment(event.target.value)}
              placeholder="如 4xxxxxxx，生成 200 个号码"
            />
          </label>
          <button type="button" className="wa-primary" onClick={() => void submit()}>
            <ShieldCheck size={15} /> 开始过滤
          </button>
        </>}
      </div>

      {notice && <div className="wa-notice" role="status">
        <AlertTriangle size={14} />
        <p>{notice}</p>
      </div>}

      <div className="wa-table" role="table" aria-label="WhatsApp 线索列表">
        <div className="wa-row wa-head" role="row">
          <span>号码</span><span>姓名</span><span>来源群</span><span>状态</span><span>操作</span>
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
              <i />{row.status === 'registered' ? '已注册' : '未注册'}
            </span>
          </span>
          <span>
            <button type="button" className="wa-action" disabled title="渠道接入后开放">
              <UserPlus size={13} /> 加入线索池
            </button>
          </span>
        </div>)}
      </div>
    </div>
  </section>
}
