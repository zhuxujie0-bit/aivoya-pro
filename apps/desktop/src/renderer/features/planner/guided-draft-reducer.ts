import type {
  CompanyRole,
  GuidedField,
  SearchImage,
  SearchLocation,
  SearchSurface,
  TaskDraft,
} from '@aivoya/contracts'

export interface GuidedControls {
  readonly mapRadiusEnabled: boolean
  readonly mapChannelsEnabled: boolean
  readonly visualChannelsEnabled: boolean
}

export interface GuidedDraftState {
  readonly taskId: string
  readonly draft: TaskDraft
  readonly controls: GuidedControls
}

export type GuidedDraftAction =
  | Readonly<{ type: 'message_submitted'; text: string }>
  | Readonly<{ type: 'server_draft_received'; draft: TaskDraft }>
  | Readonly<{ type: 'roles_changed'; roles: CompanyRole[] }>
  | Readonly<{ type: 'market_changed'; location: SearchLocation }>
  | Readonly<{
      type: 'location_resolved'
      country?: string
      city: string
      center?: { latitude: number; longitude: number }
    }>
  | Readonly<{ type: 'radius_changed'; radiusKm: number }>
  | Readonly<{ type: 'target_count_changed'; targetCount: number }>
  | Readonly<{ type: 'channels_changed'; channels: SearchSurface[] }>
  | Readonly<{ type: 'images_changed'; images: SearchImage[] }>
  | Readonly<{ type: 'field_confirmed'; field: GuidedField }>
  | Readonly<{ type: 'reset' }>

export function createGuidedState(taskId = crypto.randomUUID()): GuidedDraftState {
  return withControls(taskId, {
    originalInput: '',
    companyRoles: [],
    exclusions: [],
    location: { mode: 'global' },
    targetCount: 50,
    channels: [],
    images: [],
    confirmedFields: [],
  })
}

export function reduceGuidedDraft(state: GuidedDraftState, action: GuidedDraftAction): GuidedDraftState {
  if (action.type === 'reset') return createGuidedState()
  let draft = state.draft
  switch (action.type) {
    case 'message_submitted':
      draft = { ...draft, originalInput: action.text.trim() }
      break
    case 'server_draft_received':
      draft = action.draft
      break
    case 'roles_changed':
      draft = {
        ...draft,
        companyRoles: action.roles.includes('all') ? ['all'] : unique(action.roles),
      }
      break
    case 'market_changed':
      draft = { ...draft, location: action.location }
      break
    case 'location_resolved':
      draft = {
        ...draft,
        location: {
          mode: 'radius',
          ...(action.country ? { country: action.country } : {}),
          city: action.city,
          ...(action.center ? { center: action.center } : {}),
          radiusKm: draft.location.mode === 'radius' ? draft.location.radiusKm : 50,
        },
      }
      break
    case 'radius_changed':
      if (draft.location.mode === 'radius') {
        draft = { ...draft, location: { ...draft.location, radiusKm: action.radiusKm } }
      }
      break
    case 'target_count_changed':
      draft = { ...draft, targetCount: action.targetCount }
      break
    case 'channels_changed': {
      const hasMapLocation = draft.location.mode === 'radius'
        && Boolean(draft.location.city || draft.location.center)
      draft = {
        ...draft,
        channels: unique(action.channels).filter((surface) => (
          !isMap(surface) || hasMapLocation
        ) && (!isVisual(surface) || draft.images.length > 0)),
      }
      break
    }
    case 'images_changed':
      draft = {
        ...draft,
        images: uniqueBy(action.images, ({ localAssetId }) => localAssetId),
      }
      break
    case 'field_confirmed':
      draft = { ...draft, confirmedFields: unique([...draft.confirmedFields, action.field]) }
      break
  }
  return withControls(state.taskId, draft)
}

function withControls(taskId: string, draft: TaskDraft): GuidedDraftState {
  const mapEnabled = draft.location.mode === 'radius'
    && Boolean(draft.location.city || draft.location.center)
  return {
    taskId,
    draft,
    controls: {
      mapRadiusEnabled: mapEnabled,
      mapChannelsEnabled: mapEnabled,
      visualChannelsEnabled: draft.images.length > 0,
    },
  }
}

function isMap(surface: SearchSurface): boolean {
  return surface === 'google_maps' || surface === 'bing_maps'
}

function isVisual(surface: SearchSurface): boolean {
  return surface === 'google_lens' || surface === 'bing_visual_search'
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...new Map(values.map((value) => [key(value), value])).values()]
}
