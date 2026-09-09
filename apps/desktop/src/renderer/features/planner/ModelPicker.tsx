import { ChevronDown, Cpu } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { useT } from '../../i18n/use-locale.js'

type ModelOption = Awaited<ReturnType<AivoyaDesktopBridge['models']['list']>>['models'][number]

// 内置多模型下拉：挂载时拉清单 + 当前选中，选择后写回设置（供全部 AI 功能使用）。
// 放在各对话框的输入工具行里；未配置 key 的模型禁用并提示「待配置」。
// models 为空（拉取失败）时不渲染，绝不因此让界面报错。
export function ModelPicker({ bridge, className }: {
  readonly bridge: AivoyaDesktopBridge
  readonly className?: string
}) {
  const t = useT()
  const [models, setModels] = useState<readonly ModelOption[]>([])
  const [modelId, setModelId] = useState('')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let alive = true
    // 包一层 try/catch：models 通道不可用时（如 preload 未重建、测试里未 mock）静默不渲染，
    // 绝不因此让界面抛错。bridge.models 缺失是同步 TypeError，只有 try 能兜住。
    try {
      void bridge.models.list().then((result) => {
        if (!alive) return
        setModels(result.models)
        setModelId(result.currentId)
      }).catch(() => {})
    } catch { /* 无 models 通道：保持空清单，组件不渲染 */ }
    return () => { alive = false }
  }, [bridge])

  if (models.length === 0) return null
  const currentLabel = models.find((entry) => entry.id === modelId)?.label ?? t('fc.modelBtn')
  const select = (id: string) => {
    setOpen(false)
    const chosen = models.find((entry) => entry.id === id)
    if (!chosen?.configured || id === modelId) return
    setModelId(id)
    void bridge.models.set({ id }).then((result) => {
      setModels(result.models)
      setModelId(result.currentId)
    }).catch(() => {})
  }

  return <div className={`model-picker ${className ?? ''}`}>
    <button type="button" className={`model-picker-btn ${open ? 'on' : ''}`} onClick={() => setOpen((value) => !value)} aria-haspopup="menu" aria-expanded={open} title={t('fc.modelBtn')}>
      <Cpu size={14} /> <span className="model-picker-label">{currentLabel}</span> <ChevronDown size={12} className={`fc-skills-caret ${open ? 'open' : ''}`} />
    </button>
    {open && <>
      <button type="button" className="fc-skills-scrim" aria-label={t('fc.modelBtn')} onClick={() => setOpen(false)} />
      <div className="fc-count-menu fc-model-menu model-picker-menu" role="menu">
        {models.map((entry) => <button key={entry.id} type="button" role="menuitem" disabled={!entry.configured}
          className={`fc-count-item fc-model-item ${entry.id === modelId ? 'on' : ''}`}
          onClick={() => select(entry.id)}>
          <span className="fc-model-name">{entry.label}</span>
          <span className="fc-model-meta">{entry.configured ? (entry.note ?? entry.provider) : t('fc.modelUnconfigured')}</span>
        </button>)}
      </div>
    </>}
  </div>
}
