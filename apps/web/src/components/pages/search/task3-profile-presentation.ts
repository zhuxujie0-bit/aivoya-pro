import type { TranslationKey, TranslationVars } from '@/i18n/types'
import type { ResultProfile } from './data'
import type { BuyerDossierViewModel } from './buyer-workflow-adapter'

type LocalText = { key: TranslationKey; vars?: TranslationVars; localVars?: Readonly<Record<string, ProfileText>> }
export type ProfileText = LocalText | { original: string } | { parts: readonly ProfileText[]; separator?: string; separatorKey?: TranslationKey; trimParts?: boolean }
interface ProfileCopy {
  employees: LocalText
  website?: LocalText
  city?: LocalText
  revenue?: LocalText
  tags: readonly (LocalText | undefined)[]
  signalDates: readonly LocalText[]
  reasons?: readonly ProfileText[]
  entryPoint?: ProfileText
  intro?: ProfileText
  valuePoint?: ProfileText
  channelAdvice?: LocalText
  signalTexts?: readonly (LocalText | undefined)[]
}

// Only the actual Task3 profile producer records these descriptors. Untagged caller
// profiles (including identical strings) have no projection. Nothing is serialized.
const PROFILE_COPY = new WeakMap<ResultProfile, ProfileCopy>()
const DOSSIER_EVIDENCE_COPY = new WeakMap<BuyerDossierViewModel, readonly (ProfileText | undefined)[]>()
type Translate = (key: TranslationKey, vars?: TranslationVars) => string

function resolveProfileText(value: ProfileText, t: Translate): string {
  if ('original' in value) return value.original
  if ('parts' in value) {
    const parts = value.parts.map((part) => resolveProfileText(part, t))
    return (value.trimParts ? parts.map((part) => part.trim()).filter(Boolean) : parts).join(value.separatorKey ? t(value.separatorKey) : value.separator)
  }
  const localVars = Object.fromEntries(Object.entries(value.localVars ?? {}).map(([key, part]) => [key, resolveProfileText(part, t)]))
  return t(value.key, { ...value.vars, ...localVars })
}

export function setTask3DossierEvidenceCopy(dossier: BuyerDossierViewModel, copy: readonly (ProfileText | undefined)[]): void {
  DOSSIER_EVIDENCE_COPY.set(dossier, copy)
}

export function task3DossierEvidencePresentation(dossier: BuyerDossierViewModel | undefined, t: Translate) {
  return dossier ? DOSSIER_EVIDENCE_COPY.get(dossier)?.map((part) => part ? resolveProfileText(part, t) : undefined) : undefined
}

export function setTask3ProfileCopy(profile: ResultProfile, copy: ProfileCopy): ResultProfile {
  PROFILE_COPY.set(profile, copy)
  return profile
}

export function task3ProfilePresentation(
  profile: ResultProfile | null | undefined,
  t: (key: TranslationKey, vars?: TranslationVars) => string,
) {
  const copy = profile ? PROFILE_COPY.get(profile) : undefined
  if (!copy) return undefined
  const resolve = (value: ProfileText): string => resolveProfileText(value, t)
  const text = (value: ProfileText | undefined) => value ? resolve(value) : undefined
  return {
    employees: text(copy.employees),
    website: text(copy.website),
    city: text(copy.city),
    revenue: text(copy.revenue),
    tags: copy.tags.map(text),
    signalDates: copy.signalDates.map(text),
    reasons: copy.reasons?.map((reason) => resolve(reason).trim()),
    entryPoint: text(copy.entryPoint)?.trim(),
    intro: text(copy.intro),
    valuePoint: text(copy.valuePoint)?.trim(),
    channelAdvice: text(copy.channelAdvice),
    signalTexts: copy.signalTexts?.map(text),
  }
}
