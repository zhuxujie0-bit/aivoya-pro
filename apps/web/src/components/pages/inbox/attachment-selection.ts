import {
  attachmentErrorMessage,
  mergeAttachmentSelection,
  type AttachmentDescriptor,
  type AttachmentKind,
  type AttachmentValidationError,
} from '@/lib/email/attachment-rules'

export function selectComposerAttachmentsWithValidation<T extends AttachmentDescriptor>(
  current: readonly T[],
  incoming: readonly T[],
  kind: AttachmentKind,
): { files: T[]; error: AttachmentValidationError | null } {
  return mergeAttachmentSelection(current, incoming, kind)
}

export function selectComposerAttachments<T extends AttachmentDescriptor>(
  current: readonly T[],
  incoming: readonly T[],
  kind: AttachmentKind,
): { files: T[]; errorMessage: string | null } {
  const result = selectComposerAttachmentsWithValidation(current, incoming, kind)
  return {
    files: result.files,
    errorMessage: result.error ? attachmentErrorMessage(result.error) : null,
  }
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${trimDecimal(bytes / 1024)} KB`
  return `${trimDecimal(bytes / (1024 * 1024))} MB`
}

function trimDecimal(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '')
}
