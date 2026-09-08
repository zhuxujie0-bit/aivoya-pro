import { createElement, Fragment, type HTMLAttributes } from 'react'

import { OriginalContent } from './OriginalContent'
import { useLanguage } from './LanguageProvider'
import type { DisplayTextValue, MessageText } from './display-text'
import type { TranslationKey, TranslationVars } from './types'

interface DisplayTextContentProps extends HTMLAttributes<HTMLElement> {
  as?: 'span' | 'div'
  value: DisplayTextValue
}

/** Renders app-owned message tokens through i18n and source-owned tokens byte-for-byte. */
export function DisplayTextContent({ as = 'span', value, ...props }: DisplayTextContentProps) {
  const { t } = useLanguage()

  if (typeof value === 'string') {
    return <OriginalContent as={as} {...props}>{value}</OriginalContent>
  }
  if (value.kind === 'original') {
    return <OriginalContent as={as} {...props}>{value.value}</OriginalContent>
  }
  if (value.kind === 'message') {
    return createElement(as, props, renderMessage(value, t))
  }
  return createElement(
    as,
    props,
    value.parts.map((part, index) => (
      <Fragment key={index}>
        {part.kind === 'message'
          ? renderMessage(part, t)
          : part.kind === 'original'
            ? <OriginalContent>{part.value}</OriginalContent>
            : <DisplayTextContent value={part} />}
      </Fragment>
    )),
  )
}

function renderMessage(
  value: MessageText,
  t: (key: TranslationKey, vars?: TranslationVars) => string,
) {
  const entries = Object.entries(value.originalVars ?? {})
  if (entries.length === 0) return t(value.key, value.vars)

  const sentinels = Object.fromEntries(entries.map(([name], index) => [name, `__AIVOYA_ORIGINAL_${index}__`]))
  const rendered = t(value.key, { ...value.vars, ...sentinels })
  const values = entries.map(([, original]) => original)
  return rendered.split(/(__AIVOYA_ORIGINAL_\d+__)/).map((part, index) => {
    const match = /^__AIVOYA_ORIGINAL_(\d+)__$/.exec(part)
    return match
      ? <OriginalContent key={index}>{values[Number(match[1])]}</OriginalContent>
      : <Fragment key={index}>{part}</Fragment>
  })
}
