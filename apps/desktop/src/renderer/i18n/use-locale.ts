import { useContext } from 'react'
import { LocaleContext, type Locale, type Translate } from './i18n.js'

/** 组件里取翻译函数。没有 Provider 时退化为中文——单独渲染一个组件的测试不必包一层。 */
export function useT(): Translate {
  return useContext(LocaleContext).t
}

export function useLocale(): Locale {
  return useContext(LocaleContext).locale
}
