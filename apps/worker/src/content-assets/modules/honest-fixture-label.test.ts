import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { digitalHumanModule } from './digital-human/index.js'
import { factoryTourModule } from './factory-tour/index.js'
import type { ContentAssetFixedModule } from './types.js'

/**
 * Guards the transition both fixture-backed modules are about to make.
 *
 * FACTORY_TOUR and DIGITAL_HUMAN each declare `isFixedFixture`, and each returns a committed
 * placeholder video today. Real generation for both is being built in other sessions, and landing it
 * means editing this directory: replace `generate()`'s body, flip `isFixedFixture` to false. Those
 * are two separate edits to two separate lines, and nothing but attention connects them.
 *
 * The failure that matters is not "the flag is wrong". It is that a run which quietly falls back to
 * the placeholder still succeeds: the job completes, an asset materializes, and the asset is
 * labelled OFFLINE_FIXTURE — *accurately*, because a placeholder is what was produced. A truthful
 * label on the wrong artifact passes every honesty check we have, which is exactly why an honesty
 * check cannot be the thing that catches it. Hence a mechanical one.
 *
 * Read as source text rather than by calling `generate()` on purpose: once these modules are real,
 * invoking them costs a paid remote render, and a test that spends money to check a label would be
 * deleted long before it ever caught anything.
 */
const FIXTURE_EVIDENCE = [
  'loadFactoryTourFixture',
  'loadAcceptedDigitalHumanVideo',
  '../../fixed/',
  'OFFLINE_FIXTURE',
  'MOCK',
] as const

const MODULES: readonly Readonly<{ label: string; module: ContentAssetFixedModule; source: URL }>[] = [
  { label: 'FACTORY_TOUR', module: factoryTourModule, source: new URL('./factory-tour/index.ts', import.meta.url) },
  { label: 'DIGITAL_HUMAN', module: digitalHumanModule, source: new URL('./digital-human/index.ts', import.meta.url) },
]

describe.each(MODULES)('$label module keeps its fixture declaration and its code in agreement', ({ module, source }) => {
  it('declares isFixedFixture exactly when its code still produces the committed placeholder', async () => {
    const code = await readFile(fileURLToPath(source), 'utf8')
    const referencesFixture = FIXTURE_EVIDENCE.some((marker) => code.includes(marker))

    if (module.isFixedFixture) {
      // The safe direction, checked anyway: a module claiming to be a placeholder while producing
      // something real would understate what ships, and means the flag has stopped tracking reality
      // in one direction — which is the same defect as the dangerous direction, just pointing the
      // other way this time.
      expect(referencesFixture).toBe(true)
      return
    }

    // The dangerous direction. Reaching here means someone has declared this module real; if the
    // placeholder path is still reachable from it, a failed render can silently ship the placeholder
    // as a completed asset. Remove the fixture import and the fixture truth labels from this module
    // in the same change that flips the flag — do not leave the old path as a fallback, which is
    // the specific shape this guard exists to refuse.
    expect(referencesFixture).toBe(false)
  })
})
