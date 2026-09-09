/**
 * 界面语言。
 *
 * 不引 i18next：键的唯一来源是 messages.zh.ts，英文表声明成
 * Record<MessageKey, string>，少一个键 tsc 就红。i18next 的缺键只在运行时暴露
 * （用户看到裸 key），而这个仓库的习惯是把错误往构建期推。
 *
 * t() 必须同步：现有 75 个单测断言 + 41 个 e2e 断言直接依赖中文文案，
 * 默认 zh-CN 时渲染结果要逐字不变，异步加载会让它们全部需要改写。
 */
import { createContext } from 'react'
import { zhCN, type MessageKey } from './messages.zh.js'
import { enUS } from './messages.en.js'

export type Locale = 'zh-CN' | 'en-US'
export type TranslateVars = Readonly<Record<string, string | number>>
export type Translate = (key: MessageKey, vars?: TranslateVars) => string

const tables: Record<Locale, Record<MessageKey, string>> = { 'zh-CN': zhCN, 'en-US': enUS }

/** 把 `{name}` 换成 vars.name。缺的占位原样留着，方便一眼看出漏传了什么。 */
export function formatMessage(template: string, vars?: TranslateVars): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match)
}

export function translate(locale: Locale, key: MessageKey, vars?: TranslateVars): string {
  // 英文缺项在类型层已经挡住了；这里兜底是防 `as any` 之类的绕过，
  // 宁可显示中文也不要给用户看裸 key。
  const template = tables[locale][key] || zhCN[key]
  return formatMessage(template, vars)
}

export interface LocaleValue {
  readonly locale: Locale
  readonly t: Translate
}

export const LocaleContext = createContext<LocaleValue>({
  locale: 'zh-CN',
  t: (key, vars) => translate('zh-CN', key, vars),
})
