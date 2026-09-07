import { readFixtureBytes } from './fixture-loader.js'

/**
 * Relative to the worker package's `src/` directory — see readFixtureBytes for why the bytes are
 * resolved from `src/` even when running compiled from `dist/` (tsc does not copy .mp4 files).
 */
const ACCEPTED_VIDEO_RELATIVE_PATH = 'content-assets/fixed/fixtures/spokesperson-360-argb-aio-v2.mp4'

let cached: Uint8Array | undefined

/**
 * Loads the human-reviewed digital-human briefing accepted on 2026-08-27 (spokesperson build v2):
 * the 90-second 1280x720 24fps H.264+AAC cut assembled from Ark/MiniMax character clips, MiniMax
 * TTS voice-over and an ffmpeg concat pass. It is committed here (13,092,116 bytes) rather than
 * fetched at runtime so a deployment cannot silently come up without it.
 *
 * No integrity check happens here on purpose. createDigitalHumanModule (see
 * ../modules/digital-human/index.ts) verifies these bytes against ACCEPTED_DIGITAL_HUMAN_VIDEO's
 * byteSize and sha256 on every generate() call, and that descriptor — not this loader — is the
 * single place the expected identity is declared. Duplicating the digest here would create a second
 * copy that could drift from the first.
 *
 * Memoized because the file is 13MB and every DIGITAL_HUMAN job would otherwise re-read it from
 * disk; the module's own verification still runs per call against the cached bytes.
 */
export function loadAcceptedDigitalHumanVideo(): Uint8Array {
  cached ??= readFixtureBytes(ACCEPTED_VIDEO_RELATIVE_PATH)
  return cached
}
