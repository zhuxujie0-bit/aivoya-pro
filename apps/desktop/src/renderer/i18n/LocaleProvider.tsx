/** 语言 Context 的 Provider。纯函数与 hook 在 i18n.ts / use-locale.ts。 */
import { useCallback, useMemo, type ReactNode } from 'react'
import { LocaleContext, translate, type Locale, type Translate } from './i18n.js'

export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = useCallback<Translate>((key, vars) => translate(locale, key, vars), [locale])
  const value = useMemo(() => ({ locale, t }), [locale, t])
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}
