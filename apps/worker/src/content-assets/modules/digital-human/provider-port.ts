export type DigitalHumanVideoStatus =
  | Readonly<{ status: 'in_progress' }>
  | Readonly<{ status: 'completed'; videoUrl: string }>
  | Readonly<{ status: 'failed' }>

export class DigitalHumanVideoProviderError extends Error {
  constructor(
    readonly code: string,
    readonly stage: string,
    readonly retryable: boolean,
    readonly videoId?: string,
  ) {
    super(`${code}${videoId ? ` video_id=${videoId}` : ''}`)
    this.name = 'DigitalHumanVideoProviderError'
  }
}

export interface DigitalHumanVideoProvider {
  readonly identity: Readonly<{
    providerId: string
    apiVersion: string
    modelId: string | null
    speechProfileVersion: string
    renderProfileVersion: string
  }>
  synthesizeSpeech(input: Readonly<{
    text: string
    voiceId: string
    signal: AbortSignal
  }>): Promise<Readonly<{ audioUrl: string; durationMs?: number }>>
  submitVideo(input: Readonly<{
    imageUrl: string
    audioUrl: string
    signal: AbortSignal
  }>): Promise<Readonly<{ videoId: string }>>
  getVideoStatus(videoId: string, signal: AbortSignal): Promise<DigitalHumanVideoStatus>
}
