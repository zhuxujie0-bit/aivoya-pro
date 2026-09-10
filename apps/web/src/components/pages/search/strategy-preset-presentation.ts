import type { TranslationKey } from '@/i18n/types'
import { buildStrategy, type SearchStrategy } from './data'
import type { SearchStrategyPresentation } from './StrategyCard'

const PRESET_KEYWORDS = new Map<TranslationKey, readonly TranslationKey[]>([
  ['search.queryDefault', ['search.presetDefaultIndustry', 'search.presetDefaultRole', 'search.presetDefaultScale', 'search.presetDefaultBuyer']],
  ['search.queryMexico', ['search.presetMexicoIndustry', 'search.presetMexicoHistory', 'search.presetMexicoBuyer']],
  ['search.queryUnitedStates', ['search.queryUnitedStates', 'search.presetUnitedStatesBuyer']],
  ['search.queryUnitedArabEmirates', ['search.presetUaeIndustry', 'search.presetUaeMarket', 'search.presetUaeBuyer']],
  ['search.queryVietnam', ['search.presetVietnamIndustry', 'search.presetVietnamNeed', 'search.presetVietnamBuyer']],
  ['search.queryGermanyAutomation', ['search.presetGermanyAutomationIndustry', 'search.presetGermanyAutomationNeed', 'search.presetGermanyAutomationBuyer']],
  ['search.queryPolandFurniture', ['search.presetPolandFurnitureIndustry', 'search.presetPolandFurnitureNeed', 'search.presetPolandFurnitureBuyer']],
  ['search.queryMexicoPackaging', ['search.presetMexicoPackagingIndustry', 'search.presetMexicoPackagingNeed', 'search.presetMexicoPackagingBuyer']],
  ['search.queryVietnamAppliances', ['search.presetVietnamAppliancesIndustry', 'search.presetVietnamAppliancesNeed', 'search.presetVietnamAppliancesBuyer']],
])

// Only the explicit preset selection tags this exact generated object. Manual,
// history, and server strategies never acquire provenance from matching text.
const LOCAL_PRESETS = new WeakMap<SearchStrategy, TranslationKey>()

export function buildLocalStrategy(query: string, presetKey?: TranslationKey): SearchStrategy {
  const strategy = buildStrategy(query)
  if (presetKey && PRESET_KEYWORDS.has(presetKey)) LOCAL_PRESETS.set(strategy, presetKey)
  return strategy
}

export function localPresetPresentation(
  strategy: SearchStrategy,
  t: (key: TranslationKey) => string,
): Pick<SearchStrategyPresentation, 'industry' | 'keywordsEn'> | undefined {
  const presetKey = LOCAL_PRESETS.get(strategy)
  const keywordKeys = presetKey ? PRESET_KEYWORDS.get(presetKey) : undefined
  if (!presetKey || !keywordKeys) return undefined
  return { industry: t(presetKey), keywordsEn: keywordKeys.map((key) => t(key)) }
}
