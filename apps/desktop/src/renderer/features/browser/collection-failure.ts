export function collectionFailureText(
  reason: string | undefined,
): string {
  if (!reason) return '采集失败，请稍后重新开始任务'

  if (/ERR_INTERNET_DISCONNECTED/iu.test(reason)) {
    return '网络已断开，无法打开 Google，请恢复网络后重新开始'
  }

  if (/ERR_PROXY_CONNECTION_FAILED/iu.test(reason)) {
    return '代理连接失败，无法打开 Google，请检查网络后重新开始'
  }

  if (/ERR_TIMED_OUT/iu.test(reason)) {
    return 'Google 页面加载超时，自动重试后仍未成功'
  }

  if (
    /ERR_FAILED|ERR_CONNECTION_(?:RESET|CLOSED)|ERR_NETWORK_CHANGED/iu
      .test(reason)
  ) {
    return 'Google 页面加载失败，自动重试后仍未成功；请关闭其他 Aivoya 客户端后重试'
  }

  return `采集失败：${reason.slice(0, 180)}`
}
