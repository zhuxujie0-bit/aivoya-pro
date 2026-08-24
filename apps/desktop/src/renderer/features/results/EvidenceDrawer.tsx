import { ExternalLink, FileSearch, Save, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReviewCandidate } from './results-filter.js'

type EditableField = 'displayName' | 'websiteUrl' | 'city' | 'address'

export function EvidenceDrawer({
  item,
  onClose,
  onEdit,
}: {
  readonly item?: ReviewCandidate
  readonly onClose: () => void
  readonly onEdit: (field: EditableField, value: string) => Promise<void>
}) {
  const [draft, setDraft] = useState<Record<EditableField, string>>({ displayName: '', websiteUrl: '', city: '', address: '' })
  const [saving, setSaving] = useState<EditableField>()
  useEffect(() => {
    if (!item) return
    setDraft({
      displayName: item.candidate.displayName,
      websiteUrl: item.candidate.websiteUrl ?? '',
      city: item.candidate.city ?? '',
      address: item.candidate.address ?? '',
    })
  }, [item])
  if (!item) return null
  const save = async (field: EditableField) => {
    if (!draft[field].trim()) return
    setSaving(field)
    try { await onEdit(field, draft[field].trim()) } finally { setSaving(undefined) }
  }
  return <aside className="evidence-drawer" aria-label="字段证据">
    <header><div><span>字段证据</span><h3>{item.candidate.displayName}</h3></div><button aria-label="关闭证据" onClick={onClose}><X /></button></header>
    <div className="evidence-scroll">
      <section className="editable-fields">
        {([['displayName', '企业名称'], ['websiteUrl', '官网'], ['city', '城市'], ['address', '地址']] as const).map(([field, label]) => <label key={field}>
          <span>{label}</span><div><input
            type={field === 'websiteUrl' ? 'url' : 'text'}
            value={draft[field]}
            onChange={(event) => setDraft((value) => ({ ...value, [field]: event.target.value }))}
          /><button disabled={saving === field || !draft[field].trim()} onClick={() => void save(field)}><Save />保存</button></div>
        </label>)}
      </section>
      <section className="contact-list"><h4>公开联系方式</h4>
        {item.candidate.contacts.length === 0 ? <p>暂未提取到公开联系方式。</p> : item.candidate.contacts.map((contact) => <article key={`${contact.kind}:${contact.normalizedValue}`}>
          <span>{contact.kind}</span><strong>{contact.value}</strong>
        </article>)}
      </section>
      <section className="evidence-list"><h4><FileSearch />证据记录 · {item.candidate.evidence.length}</h4>
        {item.candidate.evidence.map((evidence, index) => <article key={`${evidence.field}:${evidence.sourceUrl}:${index}`}>
          <header><span>{evidence.field}</span><small>{methodLabel(evidence.method)}</small></header>
          <strong>{evidence.value}</strong><p>{evidence.excerpt}</p>
          <a href={evidence.sourceUrl} target="_blank" rel="noreferrer">{evidence.pageTitle}<ExternalLink /></a>
        </article>)}
      </section>
    </div>
  </aside>
}

function methodLabel(value: string): string {
  return ({ mailto: '邮箱链接', tel: '电话链接', visible_text: '可见文本', structured_data: '结构化数据', map_field: '地图字段', search_snippet: '搜索摘要', link: '页面链接', ai_classification: 'AI 判断', user_edit: '用户编辑' } as Record<string, string>)[value] ?? value
}
