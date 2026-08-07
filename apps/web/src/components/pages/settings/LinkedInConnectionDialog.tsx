import { useMemo, useState } from 'react'
import { Linkedin, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  saveLinkedInAccount,
  testLinkedInAccount,
  type LinkedInStatusDto,
} from '@/lib/linkedin/client'

interface LinkedInConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  status: LinkedInStatusDto | null
  onSaved: () => void
}

interface LinkedInDraft {
  email: string
  password: string
  dailyLimit: number
}

function draftFromStatus(status: LinkedInStatusDto | null): LinkedInDraft {
  return {
    email: status?.configured ? status.email ?? '' : '',
    password: '',
    dailyLimit: status?.configured ? status.dailyLimit ?? 40 : 40,
  }
}

interface LinkedInConnectionFormProps {
  initialDraft: LinkedInDraft
  status: LinkedInStatusDto | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

function LinkedInConnectionForm({ initialDraft, status, onOpenChange, onSaved }: LinkedInConnectionFormProps) {
  const [draft, setDraft] = useState<LinkedInDraft>(initialDraft)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)

  const update = <Key extends keyof LinkedInDraft>(key: Key, value: LinkedInDraft[Key]) => {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const test = async () => {
    setTesting(true)
    const result = await testLinkedInAccount({ email: draft.email, password: draft.password })
    setTesting(false)
    if (result.ok) {
      toast.success('LinkedIn 连接测试通过', { description: draft.email })
    } else if (result.error.category === 'challenge_required') {
      toast.error('需要安全验证', { description: result.error.message })
    } else {
      toast.error('LinkedIn 连接测试失败', { description: result.error.message })
    }
  }

  const save = async () => {
    setSaving(true)
    const result = await saveLinkedInAccount({
      email: draft.email,
      password: draft.password,
      dailyLimit: draft.dailyLimit,
    })
    setSaving(false)
    if (result.ok) {
      toast.success('LinkedIn 账号已连接', { description: `${result.account.email} 可用于真实 LinkedIn 触达。` })
      onSaved()
    } else if (result.error.category === 'challenge_required') {
      toast.error('需要安全验证', { description: result.error.message })
    } else {
      toast.error('保存失败', { description: result.error.message })
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Linkedin size={18} className="text-pine-700" />
          连接 LinkedIn 账号
        </DialogTitle>
        <DialogDescription>
          使用 LinkedIn 登录邮箱和密码连接触达通道。密码只保存在后端加密数据库中。
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 py-1">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="linkedin-email">登录邮箱</Label>
            <Input
              id="linkedin-email"
              value={draft.email}
              onChange={(event) => update('email', event.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="linkedin-password">密码</Label>
            <Input
              id="linkedin-password"
              type="password"
              value={draft.password}
              onChange={(event) => update('password', event.target.value)}
              placeholder={status?.configured ? '重新输入后更新' : 'LinkedIn 登录密码'}
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="linkedin-daily-limit">每日发送上限</Label>
            <Input
              id="linkedin-daily-limit"
              type="number"
              min={1}
              max={300}
              value={draft.dailyLimit}
              onChange={(event) => update('dailyLimit', Number(event.target.value))}
            />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="ghost" className="text-sand-600" onClick={() => onOpenChange(false)}>取消</Button>
        <Button variant="outline" disabled={testing || saving} onClick={test}>
          {testing && <Loader2 size={14} className="animate-spin" />}
          测试连接
        </Button>
        <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={testing || saving} onClick={save}>
          {saving && <Loader2 size={14} className="animate-spin" />}
          保存
        </Button>
      </DialogFooter>
    </>
  )
}

export function LinkedInConnectionDialog({ open, onOpenChange, status, onSaved }: LinkedInConnectionDialogProps) {
  const initialDraft = useMemo(() => draftFromStatus(status), [status])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[560px]">
        {open && (
          <LinkedInConnectionForm
            key={`${status?.configured ? status.email ?? 'configured' : 'new'}-${open ? 'open' : 'closed'}`}
            initialDraft={initialDraft}
            status={status}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
