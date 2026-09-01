import { createHash } from 'node:crypto'

import { loadAcceptedDigitalHumanVideo } from '../../fixed/accepted-digital-human.js'
import {
  ContentAssetModuleOutputError,
  type ContentAssetFixedGenerationMaterial,
  type ContentAssetFixedModule,
} from '../types.js'

/**
 * The one digital-human briefing video a tenant receives today: the exact human-reviewed cut
 * accepted on 2026-08-27 (spokesperson build v2) — a 90-second 1280x720 24fps H.264+AAC MP4
 * assembled from Ark/MiniMax character clips, MiniMax TTS voice-over and an ffmpeg concat pass.
 * The module never re-generates it (see `isFixedFixture` in ../types.ts) and refuses to serve any
 * bytes other than this exact file, so a wrong or truncated deployment fails loudly instead of
 * silently shipping an unreviewed video. The MP4 itself is not committed here — the wiring side
 * deploys it (object storage or bundled asset) and this descriptor is how it proves it deployed
 * the right one.
 */
export const ACCEPTED_DIGITAL_HUMAN_VIDEO = {
  filename: 'spokesperson-360-argb-aio-v2.mp4',
  mimeType: 'video/mp4',
  byteSize: 13_092_116,
  sha256: '7ce33aac6ebbaf388b106eff0e73fe9de61467110c716cde2dd5faae51fc721c',
  durationMs: 90_000,
  width: 1280,
  height: 720,
  frameRate: 24,
} as const

/**
 * Loads the accepted video's raw bytes. Injected by the wiring side so this module stays free of
 * storage decisions; must be synchronous because ContentAssetFixedModule.generate is — load once
 * at startup (or per process) and memoize rather than reading on every job.
 */
export type AcceptedDigitalHumanVideoLoader = () => Uint8Array

export function createDigitalHumanModule(
  loadAcceptedVideo: AcceptedDigitalHumanVideoLoader,
): ContentAssetFixedModule {
  return {
    contentType: 'DIGITAL_HUMAN',
    assetKind: 'DIGITAL_HUMAN',
    jobType: 'content.asset.fixed-generation.v1',
    isFixedFixture: true,
    changeNote: 'Replayed human-reviewed digital-human briefing (build v2)',
    artifactKey: `fixed/digital-human/${ACCEPTED_DIGITAL_HUMAN_VIDEO.filename}`,
    titleFor(locale) {
      return locale?.toLowerCase().startsWith('en') ? 'Digital Human Briefing' : '数字人产品讲解'
    },
    generate(): ContentAssetFixedGenerationMaterial {
      const bytes = loadAcceptedVideo()
      if (bytes.byteLength === 0) {
        throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INCOMPLETE')
      }
      if (bytes.byteLength !== ACCEPTED_DIGITAL_HUMAN_VIDEO.byteSize
        || createHash('sha256').update(bytes).digest('hex') !== ACCEPTED_DIGITAL_HUMAN_VIDEO.sha256) {
        throw new ContentAssetModuleOutputError('CONTENT_ASSET_OUTPUT_INVALID')
      }
      return {
        bytes,
        mimeType: ACCEPTED_DIGITAL_HUMAN_VIDEO.mimeType,
        filename: ACCEPTED_DIGITAL_HUMAN_VIDEO.filename,
        truthLabel: 'OFFLINE_FIXTURE',
      }
    },
  }
}

/**
 * The instance the module registry (../index.ts) serves. It replays the accepted build-v2 video
 * itself — the bytes are committed at
 * apps/worker/src/content-assets/fixed/fixtures/spokesperson-360-argb-aio-v2.mp4 and loaded by
 * loadAcceptedDigitalHumanVideo, which is memoized because the file is 13MB.
 *
 * There is deliberately no placeholder fallback. If the committed bytes are ever missing, wrong or
 * truncated, generate() throws and the job fails — a DIGITAL_HUMAN asset is either the reviewed cut
 * or it does not exist. An earlier revision of this file served a labelled placeholder clip when
 * the real asset was not yet deployed; that path is gone, because a reachable placeholder is
 * exactly the shape ../honest-fixture-label.test.ts exists to refuse.
 */
export const digitalHumanModule: ContentAssetFixedModule =
  createDigitalHumanModule(loadAcceptedDigitalHumanVideo)
