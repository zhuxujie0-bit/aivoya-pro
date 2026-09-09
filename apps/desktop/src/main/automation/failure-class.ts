/**
 * 把失败原因归成几个**可行动的**类别。
 *
 * 此前任务失败只记一个通用码 COLLECTION_FAILED，真实原因只存在数据库的
 * last_error 里——排查时得手写脚本查库才知道发生了什么，实测撞到过两次
 * （UNIQUE constraint failed 和 ERR_ABORTED 都被这个码盖住了）。
 *
 * 只带**类别**进遥测和日志，不带原始错误全文：那里面常有搜索 URL 和企业名，
 * 属于用户数据，不该离开本机。全文继续留在 last_error。
 */
export type FailureClass =
  | 'db_constraint'
  | 'network'
  | 'captcha'
  | 'timeout'
  | 'aborted'
  | 'browser'
  | 'unknown'

export function classifyFailure(error: unknown): FailureClass {
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (/UNIQUE constraint|FOREIGN KEY constraint|NOT NULL constraint|SQLITE_/iu.test(message)) return 'db_constraint'
  if (/SITE_PAGE_TIMEOUT|PAGE_SCRIPT_TIMEOUT|ETIMEDOUT|timed?[ _-]?out/iu.test(message)) return 'timeout'
  if (/ERR_ABORTED|\(\s*-3\s*\)/u.test(message)) return 'aborted'
  if (/captcha|\/sorry\/|unusual traffic/iu.test(message)) return 'captcha'
  if (/ERR_INTERNET_DISCONNECTED|ERR_PROXY|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_FAILED|ERR_SSL|ECONN|fetch failed/iu.test(message)) return 'network'
  if (/BROWSER_|WebContents|Electron/iu.test(message)) return 'browser'
  return 'unknown'
}
