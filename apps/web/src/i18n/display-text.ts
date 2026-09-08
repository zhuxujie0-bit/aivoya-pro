import type { TranslationKey, TranslationVars } from './types'

export interface MessageText {
  kind: 'message'
  key: TranslationKey
  vars?: TranslationVars
  originalVars?: Readonly<Record<string, string>>
}

export interface OriginalTextPart {
  kind: 'original'
  value: string
}

export interface SequenceText {
  kind: 'sequence'
  parts: readonly DisplayText[]
}

export type DisplayText = MessageText | OriginalTextPart | SequenceText
export type DisplayTextValue = DisplayText | string

export function messageText(key: TranslationKey, vars?: TranslationVars): MessageText {
  return vars ? { kind: 'message', key, vars } : { kind: 'message', key }
}

export function richMessageText(
  key: TranslationKey,
  vars: TranslationVars | undefined,
  originalVars: Readonly<Record<string, string>>,
): MessageText {
  return { kind: 'message', key, ...(vars ? { vars } : {}), originalVars }
}

export function originalTextPart(value: string): OriginalTextPart {
  return { kind: 'original', value }
}

export function sequenceText(...parts: readonly DisplayText[]): SequenceText {
  return { kind: 'sequence', parts }
}
