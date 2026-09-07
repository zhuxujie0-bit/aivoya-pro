import type {
  ContentAssetFixedModule,
  DigitalHumanFixedGenerationInput,
  DigitalHumanLiveGenerationMaterial,
} from '../types.js'
import type { DigitalHumanLiveRuntime } from './live-runtime.js'

export class DigitalHumanModuleConfigurationError extends Error {
  readonly code = 'DIGITAL_HUMAN_CONFIG_MISSING'

  constructor() {
    super('DIGITAL_HUMAN_CONFIG_MISSING')
    this.name = 'DigitalHumanModuleConfigurationError'
  }
}

export function createDigitalHumanModule(runtime: DigitalHumanLiveRuntime): ContentAssetFixedModule<
  DigitalHumanFixedGenerationInput,
  DigitalHumanLiveGenerationMaterial
> {
  return {
    contentType: 'DIGITAL_HUMAN',
    assetKind: 'DIGITAL_HUMAN',
    jobType: 'content.asset.fixed-generation.v1',
    isFixedFixture: false,
    changeNote: 'Provider-generated HeyGen v3 digital-human briefing',
    artifactKey: 'live/digital-human',
    titleFor(locale) {
      return locale?.toLowerCase().startsWith('en') ? 'Digital Human Briefing' : '数字人产品讲解'
    },
    async generate(input) {
      const output = await runtime.generate(input)
      return { ...output, truthLabel: 'PROVIDER_GENERATED' }
    },
  }
}

export const digitalHumanModule: ContentAssetFixedModule<
  DigitalHumanFixedGenerationInput,
  DigitalHumanLiveGenerationMaterial
> = createDigitalHumanModule({
  async generate() {
    throw new DigitalHumanModuleConfigurationError()
  },
})
