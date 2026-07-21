import { useState } from 'react'
import { motion } from 'framer-motion'
import { CircleAlert, Loader2, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { MEMBERS, type MemberRole } from './data'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const ROLE_BADGE: Record<MemberRole, string> = {
  管理员: 'bg-pine-800 text-white',
  销售: 'bg-pine-100 text-pine-700',
  审核员: 'bg-amber-100 text-amber-600',
}

const ROLE_NOTES = [
  { role: '管理员', note: '全部配置权限，含集成、账单与成员管理' },
  { role: '销售', note: '业务模块读写，不可修改集成与合规设置' },
  { role: '审核员', note: '处理审核队列，不可超范围外发授权' },
] as const

/** Section 1 — 团队与权限 */
export function TeamSection() {
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<MemberRole>('销售')
  const [sending, setSending] = useState(false)

  const sendInvite = () => {
    if (!inviteEmail.trim() || !inviteEmail.includes('@')) {
      toast.error('请输入有效邮箱地址')
      return
    }
    setSending(true)
    window.setTimeout(() => {
      setSending(false)
      setInviteOpen(false)
      setInviteEmail('')
      toast.success('邀请已发送', { description: `${inviteEmail} · 角色：${inviteRole} · 72 小时内有效` })
    }, 800)
  }

  return (
    <SettingsSection
      id="team"
      title="团队与权限"
      description="5 名成员 · 角色决定可见模块与授权范围"
      actions={
        <Button size="sm" className="bg-pine-800 text-white hover:bg-pine-700" onClick={() => setInviteOpen(true)}>
          <UserPlus size={14} />
          邀请成员
        </Button>
      }
    >
      {/* 成员表 */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead>
            <tr className="bg-sand-100 text-left">
              <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">成员</th>
              <th className="px-3 py-2 text-caption font-medium text-sand-600">角色</th>
              <th className="px-3 py-2 text-caption font-medium text-sand-600">权限范围</th>
              <th className="px-3 py-2 text-caption font-medium text-sand-600">最近活跃</th>
              <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">操作</th>
            </tr>
          </thead>
          <tbody>
            {MEMBERS.map((m, i) => (
              <motion.tr
                key={m.email}
                initial={{ opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.3, delay: i * 0.05, ease: EASE }}
                className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-50"
              >
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-body-sm font-semibold"
                      style={{ backgroundColor: m.avatarBg, color: m.avatarFg }}
                    >
                      {m.name.charAt(0)}
                    </span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
                        {m.name}
                        {m.online && <span className="h-1.5 w-1.5 rounded-full bg-success" />}
                      </p>
                      <p className="truncate font-mono text-caption text-sand-500">{m.email}</p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3">
                  <motion.span
                    initial={{ scale: 0.8, opacity: 0 }}
                    whileInView={{ scale: 1, opacity: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.25, delay: i * 0.05 + 0.1 }}
                    className={cn('rounded-full px-2 py-0.5 text-caption font-medium', ROLE_BADGE[m.role])}
                  >
                    {m.role}
                  </motion.span>
                </td>
                <td className="px-3 py-3 text-body-sm text-sand-700">{m.scope}</td>
                <td className={cn('px-3 py-3 text-caption', m.online ? 'text-success' : 'text-sand-500')}>{m.lastActive}</td>
                <td className="px-3 py-3 text-right">
                  {m.role !== '管理员' && (
                    <button
                      type="button"
                      onClick={() => toast.success('已发起停用流程', { description: `${m.name} 的会话与任务将转接给张睿` })}
                      className="cursor-pointer text-caption text-sand-500 transition-colors duration-fast hover:text-danger"
                    >
                      停用
                    </button>
                  )}
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 角色说明卡 */}
      <div className="mt-4 grid gap-3 rounded-md bg-sand-50 p-4 sm:grid-cols-3">
        {ROLE_NOTES.map((r) => (
          <div key={r.role}>
            <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium', ROLE_BADGE[r.role as MemberRole])}>{r.role}</span>
            <p className="mt-1.5 text-caption leading-5 text-sand-600">{r.note}</p>
          </div>
        ))}
      </div>

      {/* 危险区 */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/40 bg-white p-4">
        <div className="flex items-center gap-2 text-caption text-sand-600">
          <CircleAlert size={14} className="text-danger" />
          停用成员需转接其会话与任务，操作记录将进入审计日志
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="text-danger hover:bg-danger-bg hover:text-danger"
          onClick={() => toast.success('停用策略面板已打开', { description: '可配置会话转接人与数据保留周期' })}
        >
          管理停用策略
        </Button>
      </div>

      {/* 邀请成员 Modal */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="rounded-xl sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>邀请成员</DialogTitle>
            <DialogDescription>邀请邮件将包含一次性登录链接，72 小时内有效</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="mb-1.5 block text-caption font-medium text-sand-700">工作邮箱</label>
              <Input
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="name@jingcheng-auto.com"
                className="border-sand-300 font-mono"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-caption font-medium text-sand-700">角色</label>
              <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as MemberRole)}>
                <SelectTrigger className="border-sand-300">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="销售">销售 · 业务模块读写</SelectItem>
                  <SelectItem value="审核员">审核员 · 审核队列处理</SelectItem>
                  <SelectItem value="管理员">管理员 · 全部配置</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setInviteOpen(false)}>取消</Button>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={sending} onClick={sendInvite}>
              {sending && <Loader2 size={14} className="animate-spin" />}
              发送邀请
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}
