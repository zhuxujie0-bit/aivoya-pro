import type { TranslationKey, TranslationVars } from '@/i18n/types'
import type { ResultProfile } from './data'

type LocalText = { key: TranslationKey; vars?: TranslationVars }
interface ProfileCopy {
  employees: LocalText
  website?: LocalText
  city?: LocalText
  revenue?: LocalText
  tags: readonly (LocalText | undefined)[]
  signalDates: readonly LocalText[]
}

// Only the actual Task3 profile producer records these descriptors. Untagged caller
// profiles (including identical strings) have no projection. Nothing is serialized.
const PROFILE_COPY = new WeakMap<ResultProfile, ProfileCopy>()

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
  const text = (value: LocalText | undefined) => value ? t(value.key, value.vars) : undefined
  return {
    employees: text(copy.employees),
    website: text(copy.website),
    city: text(copy.city),
    revenue: text(copy.revenue),
    tags: copy.tags.map(text),
    signalDates: copy.signalDates.map(text),
  }
}
