import { CheckCircle2, Hand, Pause, RotateCcw, ShieldAlert, SkipForward, X } from 'lucide-react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { collectionFailureText } from './collection-failure.js'
import { useT } from '../../i18n/use-locale.js'
import type { Translate } from '../../i18n/i18n.js'

export type BrowserUiStatus = 'running' | 'paused' | 'needs_user' | 'user_controlled' | 'completed' | 'cancelled' | 'failed' | 'inactive'

// 主进程给的 reason 是机器码（'captcha' / 'consent'），直接显示用户看不懂，
// 而这行字决定了用户知不知道该去做什么——采集卡住时它是唯一的指引。
function verificationText(reason: string | undefined, t: Translate): string {
  if (reason === 'captcha') return t('auto.captcha')
  if (reason === 'consent') return t('auto.consent')
  return t('auto.needsUser')
}

export function AutomationBar({
  bridge,
  status,
  onStatus,
  collected = 0,
  target = 0,
  progressLabel,
  reason,
  taskId,
  onControlError,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly status: BrowserUiStatus
  readonly onStatus: (status: BrowserUiStatus) => void
  readonly collected?: number
  readonly target?: number
  /** 富化阶段进度条量的是「已提取联系方式」而不是「已发现」 */
  readonly progressLabel?: string
  readonly reason?: string | undefined
  readonly taskId?: string
  /** 控制指令被主进程拒绝时的兜底提示；不给就只把乐观状态回滚。 */
  readonly onControlError?: (message: string) => void
}) {
  const t = useT()
  const control = taskId ? { taskId } : undefined

  // 这些按钮此前是 `void bridge.browser.pause(control); onStatus('paused')`：
  // void 吞掉失败，onStatus 又无条件把界面翻成「已暂停」，2 秒后轮询再翻回来——
  // 用户看到的就是「点了没反应」。主进程会在计划已经换掉时抛 COLLECTION_PLAN_STALE，
  // 那条路径以前完全静默。现在只有真的成功了才动界面。
  const run = (action: () => Promise<unknown>, next: BrowserUiStatus) => {
    // Promise.resolve 包一层：同步抛出也要走到 catch，不能又变成静默失败。
    void Promise.resolve().then(action)
      .then(() => onStatus(next))
      .catch((error: unknown) => {
        const code = error instanceof Error ? error.message : ''
        onControlError?.(code.includes('COLLECTION_PLAN_STALE')
          ? t('auto.stale')
          : t('auto.actionFailed'))
      })
  }

  if (status === 'inactive') return <div className="automation-bar">
    <Pause size={14} />
    <span>{t('auto.notActive')}</span>
  </div>
  if (status === 'needs_user') return <div className="verification-bar">
    <ShieldAlert size={15} />
    <strong>{verificationText(reason, t)}</strong>
    <button type="button" onClick={() => run(() => bridge.browser.takeOver(control), 'user_controlled')}><Hand /> {t('auto.takeOver')}</button>
    {/* 用户常常直接在可见浏览器里就把验证过了，不会先点「接管」。
        没有这个按钮的话，任务会一直卡在 needs_user——界面上没有任何出口。 */}
    <button type="button" onClick={() => run(() => bridge.browser.resume(control), 'running')}><RotateCcw /> {t('auto.verified')}</button>
    {/* 不想过验证就跳过这条检索式，剩下的继续跑 */}
    <button type="button" onClick={() => run(() => bridge.browser.skipTask(control), 'running')}><SkipForward /> {t('auto.skipTask')}</button>
    <button type="button" onClick={() => run(() => bridge.browser.cancel(control), 'cancelled')}><X /> {t('auto.cancelTask')}</button>
  </div>
  if (status === 'user_controlled') return <div className="automation-bar user-controlled">
    <span className="auto-pulse user" />
    <span>{t('auto.youControl')}</span>
    <button type="button" onClick={() => run(() => bridge.browser.returnControl(control), 'running')}><RotateCcw /> {t('auto.handBack')}</button>
  </div>
  if (status === 'failed') return <div className="automation-bar failed" role="alert">
    <ShieldAlert size={15} />
    <span>{collectionFailureText(reason, t)}</span>
    {collected > 0 && <small>{t('auto.saved', { n: collected })}</small>}
  </div>
  if (status === 'completed') return <div className="automation-bar">
    <CheckCircle2 size={14} />
    <span>{t('auto.finished', { n: collected })}</span>
  </div>
  if (status === 'cancelled') return <div className="automation-bar">
    <X size={14} />
    <span>{t('auto.cancelled')}</span>
  </div>
  const percent = target > 0 ? Math.min(100, Math.round((collected / target) * 100)) : 0
  return <div className="automation-bar">
    <span className={`auto-pulse ${status}`} />
    <span>{status === 'paused' ? t('auto.paused')
      : progressLabel ? t('auto.enriching')
      : t('auto.searching')}</span>
    {target > 0 && <div className="auto-progress" aria-label={t('auto.progressLabel', { n: collected, total: target })}>
      <div className="auto-progress-track"><i style={{ width: `${percent}%` }} /></div>
      <small>{progressLabel ? `${progressLabel} ` : ''}{t('auto.progressCount', { n: collected, total: target })}</small>
    </div>}
    {status === 'running'
      ? <button type="button" onClick={() => run(() => bridge.browser.pause(control), 'paused')}><Pause /> {t('auto.pause')}</button>
      : <button type="button" onClick={() => run(() => bridge.browser.resume(control), 'running')}><RotateCcw /> {t('auto.resume')}</button>}
    <button type="button" onClick={() => run(() => bridge.browser.takeOver(control), 'user_controlled')}><Hand /> {t('auto.take')}</button>
    <button type="button" onClick={() => run(() => bridge.browser.cancel(control), 'cancelled')}><X /> {t('auto.cancel')}</button>
  </div>
}
