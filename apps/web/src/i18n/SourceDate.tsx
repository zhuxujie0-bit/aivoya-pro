import type { HTMLAttributes } from 'react'

import { OriginalContent } from './OriginalContent'
import { useLanguage } from './LanguageProvider'
import { formatSourceDate } from './source-date-format'

interface SourceDateProps extends HTMLAttributes<HTMLElement> {
  as?: 'span' | 'div'
  value: string
}

export function SourceDate({ as = 'span', value, ...props }: SourceDateProps) {
  const { date } = useLanguage()
  const formatted = formatSourceDate(value, date)
  if (formatted === null) return <OriginalContent as={as} {...props}>{value}</OriginalContent>
  const Component = as
  return <Component {...props}>{formatted}</Component>
}
