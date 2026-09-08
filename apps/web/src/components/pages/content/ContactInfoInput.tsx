/* eslint-disable react-refresh/only-export-components -- 历史读写 helper（rememberContactInfo 等）按约定与组件同文件导出 */
/**
 * 联系方式自定义输入框：单行起步、随内容自动向下延展的 textarea + 历史快捷 chips。
 * 历史存 localStorage（key: aivoya.contactInfo.history），最新在前、去重、上限 8 条。
 * 生成成功后由父组件调用导出的 rememberContactInfo(value) 把当前值写入历史。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useLanguage } from '@/i18n/LanguageProvider'

export const CONTACT_INFO_HISTORY_KEY = 'aivoya.contactInfo.history'
export const CONTACT_INFO_HISTORY_LIMIT = 8

const HISTORY_CHANGED_EVENT = 'aivoya:contactInfoHistoryChanged'

function readHistory(): string[] {
  try {
    const raw = window.localStorage.getItem(CONTACT_INFO_HISTORY_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
  } catch {
    return []
  }
}

function writeHistory(list: string[]) {
  try {
    window.localStorage.setItem(CONTACT_INFO_HISTORY_KEY, JSON.stringify(list))
  } catch {
    // 隐私模式等写入失败时静默降级：历史功能不可用，不影响主流程
  }
  window.dispatchEvent(new Event(HISTORY_CHANGED_EVENT))
}

/** 生成成功后调用：把联系方式写入历史（trim、去重、最新在前、上限 8 条）。返回写入后的历史。 */
export function rememberContactInfo(value: string): string[] {
  const trimmed = value.trim()
  if (!trimmed) return readHistory()
  const next = [trimmed, ...readHistory().filter((v) => v !== trimmed)].slice(0, CONTACT_INFO_HISTORY_LIMIT)
  writeHistory(next)
  return next
}

/** 删除单条历史记忆。 */
export function forgetContactInfo(value: string): string[] {
  const next = readHistory().filter((v) => v !== value)
  writeHistory(next)
  return next
}

export interface ContactInfoInputProps {
  value: string
  onChange: (v: string) => void
}

export function ContactInfoInput({ value, onChange }: ContactInfoInputProps) {
  const { t } = useLanguage()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [history, setHistory] = useState<string[]>(() => readHistory())

  // 历史变化（remember/forget，含其它实例）时刷新 chips
  useEffect(() => {
    const refresh = () => setHistory(readHistory())
    window.addEventListener(HISTORY_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(HISTORY_CHANGED_EVENT, refresh)
  }, [])

  // JS auto-resize：高度先归 auto 再撑到 scrollHeight，随 value 变化（含 chip 回填）同步
  const autoResize = useCallback(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [])

  useEffect(() => {
    autoResize()
  }, [value, autoResize])

  return (
    <div className="w-full">
      <textarea
        ref={textareaRef}
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onInput={autoResize}
        placeholder={t('content.contactInfoPlaceholder')}
        className="w-full resize-none overflow-hidden rounded-md border border-sand-200 bg-white px-3 py-2 text-body-sm leading-5 text-sand-900 placeholder:text-sand-400 focus:border-pine-600 focus:outline-none focus:ring-2 focus:ring-pine-600/20"
      />
      {history.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {history.map((item) => (
            <span
              key={item}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-sand-200 bg-sand-50 py-0.5 pl-2.5 pr-1 text-caption text-sand-700"
            >
              <button
                type="button"
                title={item}
                onClick={() => onChange(item)}
                className="max-w-[220px] cursor-pointer truncate hover:text-pine-700"
              >
                {item}
              </button>
              <button
                type="button"
                aria-label={t('content.deleteContactHistory', { item })}
                onClick={() => forgetContactInfo(item)}
                className="cursor-pointer rounded-full p-0.5 text-sand-400 hover:bg-sand-200 hover:text-sand-700"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
