import { useState } from 'react'
import { CircleHelp, Copy } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

// Same published contact as website/src/components/Footer.tsx.
const SUPPORT_EMAIL = 'hello@engintel.ai'

export function HelpDialog({ recovery = false }: { recovery?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  async function copyContact() {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL)
      setCopied(true)
      setCopyFailed(false)
    } catch {
      setCopyFailed(true)
    }
  }
  return (
    <Dialog onOpenChange={() => { setCopied(false); setCopyFailed(false) }}>
      <DialogTrigger asChild>
        {recovery
          ? <button type="button" className="text-body-sm text-pine-700 hover:underline">忘记密码？</button>
          : <button type="button" aria-label="帮助" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sand-600 hover:bg-sand-100"><CircleHelp size={17} /></button>}
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{recovery ? '找回账号访问权限' : '使用帮助'}</DialogTitle>
          <DialogDescription>{recovery ? '当前暂不提供自助密码重置。请先联系你所在企业的管理员；管理员也无法登录时，可联系官方支持。' : '按目标完成任务；每次生成、审批或发送后，查看对应页面的状态和结果。'}</DialogDescription>
        </DialogHeader>
        {!recovery && <ol className="list-decimal space-y-3 pl-5 text-sm text-sand-700">
          <li><strong>准备产品：</strong>在产品资料库上传资料，检查解析出的事实与缺失信息。</li>
          <li><strong>生成内容：</strong>选择产品与资产类型，完成后预览和下载；失败时按页面提示重试。</li>
          <li><strong>联系客户：</strong>搜索客户并补齐联系人，在活动中确认受众、内容和发送节奏。</li>
          <li><strong>跟进结果：</strong>留意活动的待审状态，处理统一回复中的来信，再查看效果分析。</li>
        </ol>}
        <div className="space-y-3 rounded-lg border border-sand-200 p-4 text-sm">
          <p>联系时请说明账号邮箱、所在企业和遇到的问题。不要提供密码或验证码。</p>
          <a className="break-all text-pine-700 underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          <div><Button variant="outline" onClick={() => { void copyContact() }}><Copy size={14} />{copied ? '联系邮箱已复制' : '复制联系邮箱'}</Button></div>
          {copyFailed && <p role="alert">未能复制，请手动选择上方邮箱。</p>}
          {copied && <p role="status">请在邮件应用中联系支持；本页面未发送邮件。</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
