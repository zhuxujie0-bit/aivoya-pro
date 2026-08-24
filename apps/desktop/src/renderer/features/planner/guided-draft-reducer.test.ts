import { describe, expect, it } from 'vitest'
import { createGuidedState, reduceGuidedDraft } from './guided-draft-reducer.js'

describe('guided draft reducer', () => {
  it('guides 汽车冲压件 without assuming country or map radius', () => {
    const state = reduceGuidedDraft(createGuidedState(), {
      type: 'message_submitted',
      text: '汽车冲压件',
    })

    expect(state.draft.originalInput).toBe('汽车冲压件')
    expect(state.draft.location).toEqual({ mode: 'global' })
    expect(state.controls.mapRadiusEnabled).toBe(false)
    expect(state.controls.mapChannelsEnabled).toBe(false)
  })

  it('enables radius and maps after Stuttgart is selected as the map location', () => {
    const product = reduceGuidedDraft(createGuidedState(), {
      type: 'message_submitted',
      text: '汽车冲压件',
    })
    const withRole = reduceGuidedDraft(product, { type: 'roles_changed', roles: ['buyer'] })
    const state = reduceGuidedDraft(withRole, {
      type: 'location_resolved',
      country: 'Germany',
      city: 'Stuttgart',
      center: { latitude: 48.7758, longitude: 9.1829 },
    })

    expect(state.controls.mapRadiusEnabled).toBe(true)
    expect(state.controls.mapChannelsEnabled).toBe(true)
    expect(state.draft.location).toMatchObject({ mode: 'radius', radiusKm: 50 })
  })

  it('never enables a map channel without a city or center', () => {
    const state = reduceGuidedDraft(createGuidedState(), {
      type: 'channels_changed',
      channels: ['google_search', 'google_maps'],
    })
    expect(state.draft.channels).toEqual(['google_search'])
  })
})
