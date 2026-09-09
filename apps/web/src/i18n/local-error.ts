import type { TranslationKey, TranslationVars } from './types'

export interface LocalErrorCopy {
  key: TranslationKey
  vars?: TranslationVars
}

type Translator = (key: TranslationKey, vars?: TranslationVars) => string
type ErrorWithMessage = { message?: string | null } | null | undefined

// Only the branch authoring a local fallback may attach copy. The public error
// and its serialized shape stay unchanged; API text never acquires provenance.
const localErrors = new WeakMap<object, LocalErrorCopy>()

export function markLocalError<T extends object>(error: T, copy: LocalErrorCopy): T {
  localErrors.set(error, copy)
  return error
}

export function getLocalErrorCopy(error: unknown): LocalErrorCopy | undefined {
  return error !== null && typeof error === 'object' ? localErrors.get(error) : undefined
}

export function localErrorMessage(error: ErrorWithMessage, t: Translator, fallback: string): string
export function localErrorMessage(error: ErrorWithMessage, t: Translator): string | undefined
export function localErrorMessage(error: ErrorWithMessage, t: Translator, fallback?: string): string | undefined {
  const copy = getLocalErrorCopy(error)
  return copy ? t(copy.key, copy.vars) : error?.message ?? fallback
}
