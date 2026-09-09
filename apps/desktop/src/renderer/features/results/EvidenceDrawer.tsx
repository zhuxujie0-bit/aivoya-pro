import { ExternalLink, FileSearch, Save, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReviewCandidate } from './results-filter.js'
import { useT } from '../../i18n/use-locale.js'
import type { Translate } from '../../i18n/i18n.js'
import type { MessageKey } from '../../i18n/messages.zh.js'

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
  const t = useT()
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
  return <aside className="evidence-drawer" aria-label={t('ev.label')}>
    <header><div><span>{t('ev.label')}</span><h3>{item.candidate.displayName}</h3></div><button aria-label={t('ev.close')} onClick={onClose}><X /></button></header>
    <div className="evidence-scroll">
      <section className="editable-fields">
        {([['displayName', 'field.displayName'], ['websiteUrl', 'field.websiteUrl'], ['city', 'field.city'], ['address', 'field.address']] as const).map(([field, label]) => <label key={field}>
          <span>{t(label)}</span><div><input
            type={field === 'websiteUrl' ? 'url' : 'text'}
            value={draft[field]}
            onChange={(event) => setDraft((value) => ({ ...value, [field]: event.target.value }))}
          /><button disabled={saving === field || !draft[field].trim()} onClick={() => void save(field)}><Save />{t('ev.save')}</button></div>
        </label>)}
      </section>
      <section className="contact-list"><h4>{t('ev.contacts')}</h4>
        {item.candidate.contacts.length === 0 ? <p>{t('ev.noContacts')}</p> : item.candidate.contacts.map((contact) => <article key={`${contact.kind}:${contact.normalizedValue}`}>
          <span>{contact.kind}</span><strong>{contact.value}</strong>
        </article>)}
      </section>
      <section className="evidence-list"><h4><FileSearch />{t('ev.records', { n: item.candidate.evidence.length })}</h4>
        {item.candidate.evidence.map((evidence, index) => <article key={`${evidence.field}:${evidence.sourceUrl}:${index}`}>
          <header><span>{evidence.field}</span><small>{methodLabel(evidence.method, t)}</small></header>
          <strong>{evidence.value}</strong><p>{evidence.excerpt}</p>
          <a href={evidence.sourceUrl} target="_blank" rel="noreferrer">{evidence.pageTitle}<ExternalLink /></a>
        </article>)}
      </section>
    </div>
  </aside>
}

const METHOD_KEYS = ['mailto', 'tel', 'visible_text', 'structured_data', 'map_field', 'search_snippet', 'link', 'ai_classification', 'user_edit'] as const
function methodLabel(value: string, t: Translate): string {
  return (METHOD_KEYS as readonly string[]).includes(value) ? t(`ev.m.${value}` as MessageKey) : value
}
