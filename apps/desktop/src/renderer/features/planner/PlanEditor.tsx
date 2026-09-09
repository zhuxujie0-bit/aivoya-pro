import { SearchPlanSchema, type SearchPlan } from '@aivoya/contracts/lead-search'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { useT } from '../../i18n/use-locale.js'

const surfaceLabels = {
  google_search: 'Google Search', bing_search: 'Bing Search',
  google_maps: 'Google Maps', bing_maps: 'Bing Maps',
  google_lens: 'Google Lens', bing_visual_search: 'Bing Visual Search',
} as const

export function PlanEditor({
  plan,
  onChange,
  onConfirm,
  pending = false,
  queueAhead = 0,
}: {
  readonly plan: SearchPlan
  readonly onChange: (plan: SearchPlan) => void
  readonly onConfirm: (plan: SearchPlan) => void | Promise<void>
  readonly pending?: boolean
  /** 已有任务在跑时按钮说「加入队列」——排队是既定行为，但按钮不能装作会立刻开始。 */
  readonly queueAhead?: number
}) {
  const t = useT()
  const validation = SearchPlanSchema.safeParse(plan)

  function patchTask(index: number, patch: Partial<SearchPlan['tasks'][number]>) {
    commit({ ...plan, tasks: plan.tasks.map((task, taskIndex) => taskIndex === index ? { ...task, ...patch } : task) })
  }

  function commit(next: SearchPlan) {
    const parsed = SearchPlanSchema.safeParse(next)
    onChange(parsed.success ? parsed.data : next)
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= plan.tasks.length) return
    const tasks = [...plan.tasks]
    ;[tasks[index], tasks[target]] = [tasks[target]!, tasks[index]!]
    commit({ ...plan, tasks })
  }

  return <div className="plan-editor">
    <header><div><span className="eyebrow">{t('pe.eyebrow')}</span><h3>{t('pe.taskCount', { n: plan.tasks.length })}</h3></div><span>{t('pe.targetCount', { n: plan.targetCount })}</span></header>
    <div className="plan-tasks">
      {plan.tasks.map((task, index) => <article key={task.id} className={!task.enabled ? 'disabled' : ''}>
        <label className="task-toggle"><input type="checkbox" checked={task.enabled} onChange={(event) => patchTask(index, { enabled: event.target.checked })} /> {surfaceLabels[task.surface]}</label>
        <input aria-label={t('pe.queryLabel', { n: index + 1 })} value={task.englishQuery} onChange={(event) => patchTask(index, { englishQuery: event.target.value })} />
        <input className="task-limit" type="number" min={1} max={500} value={task.resultLimit} onChange={(event) => patchTask(index, { resultLimit: Number(event.target.value) })} />
        <button type="button" aria-label={t('pe.moveUp')} onClick={() => move(index, -1)}><ArrowUp /></button>
        <button type="button" aria-label={t('pe.moveDown')} onClick={() => move(index, 1)}><ArrowDown /></button>
        <button type="button" aria-label={t('pe.delete')} onClick={() => commit({ ...plan, tasks: plan.tasks.filter((_, taskIndex) => taskIndex !== index) })}><Trash2 /></button>
      </article>)}
    </div>
    {plan.tasks.length < 12 && <button type="button" className="add-task" onClick={() => commit({
      ...plan,
      tasks: [...plan.tasks, {
        id: crypto.randomUUID(), surface: 'google_search', englishQuery: '', resultLimit: plan.targetCount,
        imageAssetIds: [], enabled: true, status: 'draft',
      }],
    })}><Plus /> {t('pe.addQuery')}</button>}
    {!validation.success && <div className="plan-error">{t('pe.invalid')}</div>}
    <button type="button" className="confirm-plan" disabled={!validation.success || pending} onClick={() => validation.success && void onConfirm(validation.data)}>{pending ? t('pe.submitting') : queueAhead > 0 ? t('ds.enqueue', { n: queueAhead }) : t('pe.confirmStart')}</button>
    <small className="privacy-note">{t('gc.privacy')}</small>
  </div>
}
