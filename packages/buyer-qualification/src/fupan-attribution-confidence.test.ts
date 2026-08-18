import { describe, expect, it } from 'vitest'

import type { OutcomeAttribution } from '@aivoya/contracts'

import {
  compareAttributionLevels,
  computeAttributionObservationConfidence,
  computeAttributionRateInterval,
} from './fupan-attribution-confidence.js'

type Observation = OutcomeAttribution['observations'][number]

function observation(
  dimension: string,
  level: string,
  outcomeType: string,
  denominator: number,
  numerator: number,
  uncertaintyReasons: string[] = [],
): Observation {
  return {
    dimension: dimension as Observation['dimension'],
    level,
    outcomeType: outcomeType as Observation['outcomeType'],
    denominator,
    numerator,
    observedRate: denominator === 0 ? 0 : numerator / denominator,
    coverage: 1,
    uncertaintyReasons,
  }
}

function widthOf(interval: { lower: number; upper: number }): number {
  return interval.upper - interval.lower
}

describe('attribution rate confidence interval', () => {
  it('bounds the point estimate with an interval instead of collapsing to it', () => {
    const interval = computeAttributionRateInterval(1, 2)
    expect(interval.method).toBe('wilson-score-95')
    expect(interval.observedRate).toBe(0.5)
    expect(interval.lower).toBeGreaterThanOrEqual(0)
    expect(interval.upper).toBeLessThanOrEqual(1)
    expect(interval.lower).toBeLessThan(interval.observedRate)
    expect(interval.upper).toBeGreaterThan(interval.observedRate)
    expect(interval.upper).toBeGreaterThan(interval.lower)
    // Hand-computed Wilson 95% interval for 1/2.
    expect(interval.lower).toBeCloseTo(0.0945, 3)
    expect(interval.upper).toBeCloseTo(0.9055, 3)
  })

  it('widens as the supporting sample shrinks at the same observed rate', () => {
    const large = computeAttributionRateInterval(50, 100)
    const medium = computeAttributionRateInterval(5, 10)
    const small = computeAttributionRateInterval(1, 2)
    expect(large.observedRate).toBe(0.5)
    expect(medium.observedRate).toBe(0.5)
    expect(small.observedRate).toBe(0.5)
    expect(widthOf(small)).toBeGreaterThan(widthOf(medium))
    expect(widthOf(medium)).toBeGreaterThan(widthOf(large))
    expect(widthOf(large)).toBeLessThan(0.2)
    expect(widthOf(small)).toBeGreaterThan(0.5)
  })

  it('keeps a non-degenerate interval at the count boundaries', () => {
    const allHits = computeAttributionRateInterval(2, 2)
    expect(allHits.upper).toBe(1)
    expect(allHits.lower).toBeGreaterThan(0)
    expect(allHits.lower).toBeLessThan(allHits.upper)

    const noHits = computeAttributionRateInterval(0, 2)
    expect(noHits.lower).toBe(0)
    expect(noHits.upper).toBeGreaterThan(0)
    expect(noHits.lower).toBeLessThan(noHits.upper)

    const empty = computeAttributionRateInterval(0, 0)
    expect(empty.lower).toBe(0)
    expect(empty.upper).toBe(1)
  })

  it('attaches one interval per observation and preserves its identity and uncertainty', () => {
    const observations = [
      observation('buyerSegment', 'segment-a', 'REPLIED', 2, 2),
      observation('buyerSegment', 'segment-b', 'NO_RESPONSE', 3, 1, ['BELOW_POLICY_SAMPLE']),
    ]
    const confidence = computeAttributionObservationConfidence(observations)
    expect(confidence).toHaveLength(2)
    expect(confidence[0]).toMatchObject({
      dimension: 'buyerSegment',
      level: 'segment-a',
      outcomeType: 'REPLIED',
      numerator: 2,
      denominator: 2,
      observedRate: 1,
      uncertaintyReasons: [],
    })
    expect(confidence[1]?.uncertaintyReasons).toEqual(['BELOW_POLICY_SAMPLE'])
    for (const entry of confidence) {
      const expected = computeAttributionRateInterval(entry.numerator, entry.denominator)
      expect(entry.interval.lower).toBe(expected.lower)
      expect(entry.interval.upper).toBe(expected.upper)
      expect(entry.interval.upper).toBeGreaterThan(entry.interval.lower)
    }
    // The derived view must not mutate the frozen artifact observations.
    expect(observations[0]).not.toHaveProperty('interval')
  })
})

describe('within-dimension level comparison', () => {
  it('ranks levels of one dimension by observed rate for one outcome type', () => {
    const observations = [
      observation('channel', 'email', 'REPLIED', 10, 8),
      observation('channel', 'whatsapp', 'REPLIED', 10, 5),
      observation('channel', 'linkedin', 'REPLIED', 10, 3),
      observation('channel', 'email', 'CLICKED', 10, 1),
      observation('buyerSegment', 'segment-a', 'REPLIED', 4, 4),
    ]
    const comparisons = compareAttributionLevels(observations, 'channel')
    expect(comparisons.map((entry) => entry.outcomeType)).toEqual(['CLICKED', 'REPLIED'])
    const comparison = comparisons.find((entry) => entry.outcomeType === 'REPLIED')
    expect(comparison?.dimension).toBe('channel')
    expect(comparison?.outcomeType).toBe('REPLIED')
    expect(comparison?.rankedLevels.map((entry) => entry.level)).toEqual(['email', 'whatsapp', 'linkedin'])
    expect(comparison?.rankedLevels.map((entry) => entry.observedRate)).toEqual([0.8, 0.5, 0.3])
    expect(comparison?.rankedLevels.map((entry) => entry.numerator)).toEqual([8, 5, 3])
  })

  it('claims a difference only when the supporting intervals do not overlap', () => {
    const separated = compareAttributionLevels([
      observation('channel', 'email', 'REPLIED', 100, 90),
      observation('channel', 'linkedin', 'REPLIED', 100, 10),
    ], 'channel')[0]
    expect(separated?.pairwise).toHaveLength(1)
    const pair = separated?.pairwise[0]
    expect(pair?.higherLevel).toBe('email')
    expect(pair?.lowerLevel).toBe('linkedin')
    expect(pair?.rateDifference).toBeCloseTo(0.8, 10)
    expect(pair?.intervalsOverlap).toBe(false)
    expect(pair?.differenceClaimed).toBe(true)
  })

  it('never claims a difference while the intervals overlap, even with a 2-point rate gap', () => {
    // 2/2 vs 0/2: the point estimates differ by 1.0 but the samples are tiny,
    // so the intervals overlap heavily and no difference may be claimed.
    const overlapping = compareAttributionLevels([
      observation('buyerSegment', 'segment-a', 'REPLIED', 2, 2),
      observation('buyerSegment', 'segment-b', 'REPLIED', 2, 0),
    ], 'buyerSegment')[0]
    const pair = overlapping?.pairwise[0]
    expect(pair?.rateDifference).toBe(1)
    expect(pair?.intervalsOverlap).toBe(true)
    expect(pair?.differenceClaimed).toBe(false)
  })

  it('never claims a difference between equal point estimates', () => {
    const tied = compareAttributionLevels([
      observation('offer', 'offer-a', 'CLICKED', 50, 25),
      observation('offer', 'offer-b', 'CLICKED', 50, 25),
    ], 'offer')[0]
    expect(tied?.rankedLevels.map((entry) => entry.level)).toEqual(['offer-a', 'offer-b'])
    expect(tied?.pairwise[0]?.rateDifference).toBe(0)
    expect(tied?.pairwise[0]?.differenceClaimed).toBe(false)
  })

  it('keeps ordering deterministic for identical inputs', () => {
    const observations = [
      observation('scheduleBucket', 'weekday-pm', 'REPLIED', 20, 10),
      observation('scheduleBucket', 'weekday-am', 'REPLIED', 20, 10),
      observation('scheduleBucket', 'weekend', 'REPLIED', 20, 12),
    ]
    const first = compareAttributionLevels(observations, 'scheduleBucket')
    const second = compareAttributionLevels([...observations].reverse(), 'scheduleBucket')
    expect(second).toEqual(first)
    expect(first[0]?.rankedLevels.map((entry) => entry.level)).toEqual(['weekend', 'weekday-am', 'weekday-pm'])
  })
})
