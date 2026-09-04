import { CheckCircle2, Hand, Pause, RotateCcw, ShieldAlert, SkipForward, X } from 'lucide-react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { collectionFailureText } from './collection-failure.js'

export type BrowserUiStatus = 'running' | 'paused' | 'needs_user' | 'user_controlled' | 'completed' | 'cancelled' | 'failed' | 'inactive'

// 主进程给的 reason 是机器码（'captcha' / 'consent'），直接显示用户看不懂，
// 而这行字决定了用户知不知道该去做什么——采集卡住时它是唯一的指引。
function verificationText(reason: string | undefined): string {
  if (reason === 'captcha') return 'Google 要求人机验证，自动采集已停止'
  if (reason === 'consent') return '需要先同意 Cookie 声明，自动采集已停止'
  return '需要你在浏览器里完成一步操作，自动采集已停止'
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
          ? '这个任务已经不是当前正在采集的任务了，界面正在刷新。'
          : '操作没有生效，请重试。')
      })
  }

  if (status === 'inactive') return <div className="automation-bar">
    <Pause size={14} />
    <span>这个任务当前不在采集中——另一个任务正在运行，它会排队等待</span>
  </div>
  if (status === 'needs_user') return <div className="verification-bar">
    <ShieldAlert size={15} />
    <strong>{verificationText(reason)}</strong>
    <button type="button" onClick={() => run(() => bridge.browser.takeOver(control), 'user_controlled')}><Hand /> 接管浏览器</button>
    {/* 用户常常直接在可见浏览器里就把验证过了，不会先点「接管」。
        没有这个按钮的话，任务会一直卡在 needs_user——界面上没有任何出口。 */}
    <button type="button" onClick={() => run(() => bridge.browser.resume(control), 'running')}><RotateCcw /> 已完成验证，继续</button>
    {/* 不想过验证就跳过这条检索式，剩下的继续跑 */}
    <button type="button" onClick={() => run(() => bridge.browser.skipTask(control), 'running')}><SkipForward /> 跳过此任务</button>
    <button type="button" onClick={() => run(() => bridge.browser.cancel(control), 'cancelled')}><X /> 取消任务</button>
  </div>
  if (status === 'user_controlled') return <div className="automation-bar user-controlled">
    <span className="auto-pulse user" />
    <span>你正在控制浏览器，完成验证后交还即可继续</span>
    <button type="button" onClick={() => run(() => bridge.browser.returnControl(control), 'running')}><RotateCcw /> 交还给 AI</button>
  </div>
  if (status === 'failed') return <div className="automation-bar failed" role="alert">
    <ShieldAlert size={15} />
    <span>{collectionFailureText(reason)}</span>
    {collected > 0 && <small>已保存 {collected} 家候选</small>}
  </div>
  if (status === 'completed') return <div className="automation-bar">
    <CheckCircle2 size={14} />
    <span>采集已结束，共 {collected} 家，可在左侧审核结果</span>
  </div>
  if (status === 'cancelled') return <div className="automation-bar">
    <X size={14} />
    <span>采集已取消，已保存的候选仍可在左侧审核</span>
  </div>
  const percent = target > 0 ? Math.min(100, Math.round((collected / target) * 100)) : 0
  return <div className="automation-bar">
    <span className={`auto-pulse ${status}`} />
    <span>{status === 'paused' ? '自动采集已暂停'
      : progressLabel ? '后台正在访问官网提取邮箱与社媒；右侧仍保留可见搜索页'
      : '正在可见搜索页中自动采集'}</span>
    {target > 0 && <div className="auto-progress" aria-label={`采集进度 ${collected}/${target} 家`}>
      <div className="auto-progress-track"><i style={{ width: `${percent}%` }} /></div>
      <small>{progressLabel ? `${progressLabel} ` : ''}{collected}/{target} 家</small>
    </div>}
    {status === 'running'
      ? <button type="button" onClick={() => run(() => bridge.browser.pause(control), 'paused')}><Pause /> 暂停</button>
      : <button type="button" onClick={() => run(() => bridge.browser.resume(control), 'running')}><RotateCcw /> 继续</button>}
    <button type="button" onClick={() => run(() => bridge.browser.takeOver(control), 'user_controlled')}><Hand /> 接管</button>
    <button type="button" onClick={() => run(() => bridge.browser.cancel(control), 'cancelled')}><X /> 取消</button>
  </div>
}
