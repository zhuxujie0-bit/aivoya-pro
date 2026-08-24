import type { SearchSurface } from '@aivoya/contracts'
import { BingMapsV1 } from './bing-maps-v1.js'
import { BingSearchV1 } from './bing-search-v1.js'
import { GoogleMapsV1 } from './google-maps-v1.js'
import { GoogleSearchV1 } from './google-search-v1.js'
import { GoogleLensV1 } from './google-lens-v1.js'
import { BingVisualSearchV1 } from './bing-visual-search-v1.js'
import type { SurfaceAdapter } from './surface-adapter.js'

export interface SurfaceRegistry {
  get(surface: SearchSurface): SurfaceAdapter
}

export function createSurfaceRegistry(): SurfaceRegistry {
  const adapters: readonly SurfaceAdapter[] = [
    new GoogleSearchV1(),
    new BingSearchV1(),
    new GoogleMapsV1(),
    new BingMapsV1(),
    new GoogleLensV1(),
    new BingVisualSearchV1(),
  ]
  const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]))
  return {
    get: (surface) => {
      const adapter = byId.get(surface)
      if (!adapter) throw new Error(`SURFACE_NOT_SUPPORTED:${surface}`)
      return adapter
    },
  }
}
