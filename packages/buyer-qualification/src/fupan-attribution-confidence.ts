import type { OutcomeAttribution } from '@aivoya/contracts'

type Observation = OutcomeAttribution['observations'][number]

/** Deterministic 95% interval for a binomial rate; never collapses to a point. */
export const ATTRIBUTION_CONFIDENCE_METHOD = 'wilson-score-95' as const

const WILSON_Z = 1.96
const WILSON_Z_SQUARED = WILSON_Z * WILSON_Z

export type AttributionRateInterval = {
  method: typeof ATTRIBUTION_CONFIDENCE_METHOD
  numerator: number
  denominator: number
  observedRate: number
  lower: number
  upper: number
}

/**
 * Wilson score interval for the rate behind one observation. The width is a
 * pure function of the supporting counts: tiny samples produce wide
 * intervals, and the interval never degenerates to the point estimate.
 */
export function computeAttributionRateInterval(
  numerator: number,
  denominator: number,
): AttributionRateInterval {
  const observedRate = denominator === 0 ? 0 : numerator / denominator
  if (denominator === 0) {
    return {
      method: ATTRIBUTION_CONFIDENCE_METHOD,
      numerator,
      denominator,
      observedRate,
      lower: 0,
      upper: 1,
    }
  }
  const shrink = 1 + WILSON_Z_SQUARED / denominator
  const center = (observedRate + WILSON_Z_SQUARED / (2 * denominator)) / shrink
  const margin = (WILSON_Z / shrink) * Math.sqrt(
    (observedRate * (1 - observedRate)) / denominator
    + WILSON_Z_SQUARED / (4 * denominator * denominator),
  )
  return {
    method: ATTRIBUTION_CONFIDENCE_METHOD,
    numerator,
    denominator,
    observedRate,
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin),
  }
}

export type AttributionObservationConfidence = {
  dimension: Observation['dimension']
  level: Observation['level']
  outcomeType: Observation['outcomeType']
  numerator: number
  denominator: number
  observedRate: number
  interval: Pick<AttributionRateInterval, 'method' | 'lower' | 'upper'>
  uncertaintyReasons: readonly string[]
}

/**
 * Read-only derived view: attaches a confidence interval to every artifact
 * observation without mutating the frozen attribution artifact.
 */
export function computeAttributionObservationConfidence(
  observations: readonly Observation[],
): AttributionObservationConfidence[] {
  return observations.map((observation) => {
    const interval = computeAttributionRateInterval(observation.numerator, observation.denominator)
    return {
      dimension: observation.dimension,
      level: observation.level,
      outcomeType: observation.outcomeType,
      numerator: observation.numerator,
      denominator: observation.denominator,
      observedRate: observation.observedRate,
      interval: { method: interval.method, lower: interval.lower, upper: interval.upper },
      uncertaintyReasons: observation.uncertaintyReasons,
    }
  })
}

export type AttributionRankedLevel = {
  level: string
  numerator: number
  denominator: number
  observedRate: number
  interval: Pick<AttributionRateInterval, 'method' | 'lower' | 'upper'>
}

export type AttributionLevelPairwiseComparison = {
  higherLevel: string
  lowerLevel: string
  rateDifference: number
  intervalsOverlap: boolean
  differenceClaimed: boolean
}

export type AttributionLevelComparison = {
  dimension: string
  outcomeType: string
  rankedLevels: AttributionRankedLevel[]
  pairwise: AttributionLevelPairwiseComparison[]
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Compares levels inside one dimension, one outcome type at a time. Levels
 * are ranked by observed rate; a difference between two levels is claimed
 * only when their supporting intervals do not overlap. Overlapping
 * intervals always mean "no difference claimed", however far apart the
 * point estimates look.
 */
export function compareAttributionLevels(
  observations: readonly Observation[],
  dimension: string,
): AttributionLevelComparison[] {
  const relevant = observations.filter((observation) => observation.dimension === dimension)
  const outcomeTypes = [...new Set(relevant.map((observation) => observation.outcomeType))].sort(compareUtf16)
  return outcomeTypes.map((outcomeType) => {
    const rankedLevels = relevant
      .filter((observation) => observation.outcomeType === outcomeType)
      .map((observation) => {
        const interval = computeAttributionRateInterval(observation.numerator, observation.denominator)
        return {
          level: observation.level,
          numerator: observation.numerator,
          denominator: observation.denominator,
          observedRate: observation.observedRate,
          interval: { method: interval.method, lower: interval.lower, upper: interval.upper },
        }
      })
      .sort((left, right) =>
        right.observedRate - left.observedRate || compareUtf16(left.level, right.level))
    const pairwise: AttributionLevelPairwiseComparison[] = []
    for (let higher = 0; higher < rankedLevels.length; higher += 1) {
      for (let lower = higher + 1; lower < rankedLevels.length; lower += 1) {
        const leading = rankedLevels[higher] as AttributionRankedLevel
        const trailing = rankedLevels[lower] as AttributionRankedLevel
        const rateDifference = leading.observedRate - trailing.observedRate
        const intervalsOverlap = leading.interval.lower <= trailing.interval.upper
          && trailing.interval.lower <= leading.interval.upper
        pairwise.push({
          higherLevel: leading.level,
          lowerLevel: trailing.level,
          rateDifference,
          intervalsOverlap,
          differenceClaimed: rateDifference > 0 && !intervalsOverlap,
        })
      }
    }
    return { dimension, outcomeType, rankedLevels, pairwise }
  })
}
