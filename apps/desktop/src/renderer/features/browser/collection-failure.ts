import type { Translate } from '../../i18n/i18n.js'
export function collectionFailureText(
  reason: string | undefined,
  t: Translate,
): string {
  if (!reason) return t('cf.generic')

  if (/ERR_INTERNET_DISCONNECTED/iu.test(reason)) {
    return t('cf.offline')
  }

  if (/ERR_PROXY_CONNECTION_FAILED/iu.test(reason)) {
    return t('cf.proxy')
  }

  if (/ERR_TIMED_OUT/iu.test(reason)) {
    return t('cf.timeout')
  }

  if (
    /ERR_FAILED|ERR_CONNECTION_(?:RESET|CLOSED)|ERR_NETWORK_CHANGED/iu
      .test(reason)
  ) {
    return t('cf.loadFailed')
  }

  return t('cf.withReason', { reason: reason.slice(0, 180) })
}
