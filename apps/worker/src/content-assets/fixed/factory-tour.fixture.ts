import { readFixtureBytes, verifyFixtureDigest } from './fixture-loader.js'

const FIXTURE_RELATIVE_PATH = 'content-assets/fixed/fixtures/factory-tour.mp4'
// sha256 of the committed fixture bytes, computed once when the fixture was generated. Any drift
// (corruption, accidental edit) fails the job closed instead of silently serving different bytes.
const EXPECTED_SHA256 = '525ca27388f077e91586fed14d562db3e894b349def4bc423e8a6c110cfa6b57'

export type FactoryTourFixtureOutput = Readonly<{
  bytes: Uint8Array
  mimeType: 'video/mp4'
  filename: string
  truthLabel: 'OFFLINE_FIXTURE'
}>

/**
 * Explicit test/historical fixture only. Canonical production FACTORY_TOUR never imports this
 * loader and instead fails closed through the live Aivo module. This returns a committed, silent,
 * ~2s MP4 (a generic illustrated factory-floor placeholder with an "OFFLINE_FIXTURE" caption baked
 * in as a static frame — not footage of any real factory). Generated once with local tools
 * (Pillow for the caption/artwork, ffmpeg -loop to encode a static PNG into h264 — no drawtext
 * filter available/used, no network, no paid API) and committed as a binary fixture; nothing is
 * synthesized at worker runtime.
 */
export function loadFactoryTourFixture(): FactoryTourFixtureOutput {
  const bytes = readFixtureBytes(FIXTURE_RELATIVE_PATH)
  verifyFixtureDigest(bytes, EXPECTED_SHA256, 'FACTORY_TOUR_FIXTURE_DIGEST_MISMATCH')
  return {
    bytes,
    mimeType: 'video/mp4',
    filename: 'factory-tour-offline-fixture.mp4',
    truthLabel: 'OFFLINE_FIXTURE',
  }
}
