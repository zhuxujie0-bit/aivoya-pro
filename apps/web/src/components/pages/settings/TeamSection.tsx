import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { CircleAlert, Lock, ShieldCheck, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SettingsSection } from './Section'
import {
  SUB_ACCOUNT_LIMIT,
  WORKSPACE_FUNCTIONS,
  defaultSubAccountFunctions,
  functionLabel,
  grantableFunctionIds,
  remainingSubAccountSlots,
  toggleFunction,
  type WorkspaceFunctionId,
} from '@/lib/team/workspace-access'
import {
  SubAccountError,
  createSubAccount,
  deactivateSubAccount,
  listSubAccounts,
  updateSubAccountFunctions,
  type SubAccount,
} from '@/lib/team/sub-account-store'
import { getSession, isAdminSession, ownerSession } from '@/lib/team/session'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]
const GRANTABLE = WORKSPACE_FUNCTIONS.filter((fn) => !fn.adminOnly)

/** Section 1 — 团队与权限：管理员可创建至多 10 个子账号并分配功能。 */
export function TeamSection() {
  const session = useMemo(() => getSession() ?? ownerSession(), [])
  const isAdmin = isAdminSession(session)

  const [subAccounts, setSubAccounts] = useState<SubAccount[]>(() => listSubAccounts())
  const [createOpen, setCreateOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [newFunctions, setNewFunctions] = useState<WorkspaceFunctionId[]>(defaultSubAccountFunctions())
  const [editing, setEditing] = useState<SubAccount | null>(null)
  const [editFunctions, setEditFunctions] = useState<WorkspaceFunctionId[]>([])

  const refresh = () => setSubAccounts(listSubAccounts())

  const activeCount = subAccounts.filter((account) => account.status === 'active').length
  const remaining = remainingSubAccountSlots(activeCount)
  const atLimit = remaining <= 0

  const openCreate = () => {
    setEmail('')
    setDisplayName('')
    setNewFunctions(defaultSubAccountFunctions())
    setCreateOpen(true)
  }

  const submitCreate = () => {
    try {
      createSubAccount({ email, displayName, functions: newFunctions })
      refresh()
      setCreateOpen(false)
      toast.success('子账号已创建', { description: `${displayName.trim()} · ${email.trim().toLowerCase()}` })
    } catch (error) {
      toast.error(error instanceof SubAccountError ? error.message : '子账号创建失败，请重试')
    }
  }

  const openEdit = (account: SubAccount) => {
    setEditing(account)
    setEditFunctions(account.functions)
  }

  const submitEdit = () => {
    if (!editing) return
    try {
      updateSubAccountFunctions(editing.id, editFunctions)
      refresh()
      setEditing(null)
      toast.success('功能权限已更新', { description: editing.displayName })
    } catch (error) {
      toast.error(error instanceof SubAccountError ? error.message : '更新失败，请重试')
    }
  }

  const deactivate = (account: SubAccount) => {
    try {
      deactivateSubAccount(account.id)
      refresh()
      toast.success('子账号已停用', { description: account.displayName })
    } catch (error) {
      toast.error(error instanceof SubAccountError ? error.message : '停用失败，请重试')
    }
  }

  const activeAccounts = subAccounts.filter((account) => account.status === 'active')

  return (
    <SettingsSection
      id="team"
      title="团队与权限"
      description={`${activeCount}/${SUB_ACCOUNT_LIMIT} 个子账号 · 管理员可分配可用功能`}
      actions={
        isAdmin ? (
          <Button
            size="sm"
            className="bg-pine-800 text-white hover:bg-pine-700"
            onClick={openCreate}
            disabled={atLimit}
            title={atLimit ? `已达到 ${SUB_ACCOUNT_LIMIT} 个子账号上限` : undefined}
          >
            <UserPlus size={14} />
            新建子账号
          </Button>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-caption text-sand-500">
            <Lock size={13} />
            仅管理员可管理
          </span>
        )
      }
    >
      {/* 管理员账户 */}
      <div className="mb-3 flex items-center justify-between rounded-md border border-pine-200 bg-pine-50/50 p-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-pine-800 text-body-sm font-semibold text-white">
            {session.displayName.charAt(0)}
          </span>
          <div>
            <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
              {session.displayName}
              <span className="inline-flex items-center gap-1 rounded-full bg-pine-800 px-2 py-0.5 text-caption font-medium text-white">
                <ShieldCheck size={11} />
                管理员
              </span>
            </p>
            <p className="font-mono text-caption text-sand-500">{session.email}</p>
          </div>
        </div>
        <span className="text-caption text-sand-600">全部功能</span>
      </div>

      {/* 子账号表 */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead>
            <tr className="bg-sand-100 text-left">
              <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">子账号</th>
              <th className="px-3 py-2 text-caption font-medium text-sand-600">已分配功能</th>
              <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">操作</th>
            </tr>
          </thead>
          <tbody>
            {activeAccounts.map((account, i) => (
              <motion.tr
                key={account.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: i * 0.04, ease: EASE }}
                className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-50"
              >
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-pine-100 text-body-sm font-semibold text-pine-700">
                      {account.displayName.charAt(0)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-body-sm font-medium text-sand-900">{account.displayName}</p>
                      <p className="truncate font-mono text-caption text-sand-500">{account.email}</p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {account.functions.length === 0 ? (
                      <span className="text-caption text-sand-400">未分配</span>
                    ) : (
                      account.functions.map((id) => (
                        <span key={id} className="rounded-full bg-pine-50 px-2 py-0.5 text-caption text-pine-700">
                          {functionLabel(id)}
                        </span>
                      ))
                    )}
                  </div>
                </td>
                <td className="px-3 py-3 text-right">
                  {isAdmin && (
                    <div className="flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => openEdit(account)}
                        className="cursor-pointer text-caption text-pine-700 transition-colors duration-fast hover:text-pine-600"
                      >
                        编辑功能
                      </button>
                      <button
                        type="button"
                        onClick={() => deactivate(account)}
                        className="cursor-pointer text-caption text-sand-500 transition-colors duration-fast hover:text-danger"
                      >
                        停用
                      </button>
                    </div>
                  )}
                </td>
              </motion.tr>
            ))}
            {activeAccounts.length === 0 && (
              <tr>
                <td colSpan={3} className="px-3 py-6 text-center text-caption text-sand-500">
                  {isAdmin ? '还没有子账号，点击「新建子账号」创建第一个' : '当前没有子账号'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* 上限提示 */}
      {isAdmin && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/40 bg-white p-4">
          <div className="flex items-center gap-2 text-caption text-sand-600">
            <CircleAlert size={14} className="text-danger" />
            每个管理员最多可创建 {SUB_ACCOUNT_LIMIT} 个子账号，当前剩余 {remaining} 个名额；停用子账号会释放名额
          </div>
        </div>
      )}

      {/* 新建子账号 Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="rounded-xl sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>新建子账号</DialogTitle>
            <DialogDescription>子账号使用邮箱登录，仅可访问你分配的功能</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="mb-1.5 block text-caption font-medium text-sand-700">成员姓名</label>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="王珂" className="border-sand-300" />
            </div>
            <div>
              <label className="mb-1.5 block text-caption font-medium text-sand-700">登录邮箱</label>
              <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@jingcheng-auto.com" className="border-sand-300 font-mono" />
            </div>
            <div>
              <p className="mb-2 text-caption font-medium text-sand-700">可用功能</p>
              <div className="grid grid-cols-2 gap-2">
                {GRANTABLE.map((fn) => (
                  <label key={fn.id} className="flex cursor-pointer items-start gap-2 rounded-md border border-sand-200 p-2 hover:bg-sand-50">
                    <Checkbox
                      checked={newFunctions.includes(fn.id)}
                      onCheckedChange={(v) => setNewFunctions((prev) => toggleFunction(prev, fn.id, v === true))}
                    />
                    <span>
                      <span className="block text-caption font-medium text-sand-800">{fn.label}</span>
                      <span className="block text-micro text-sand-500">{fn.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={submitCreate}>创建子账号</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑功能 Modal */}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="rounded-xl sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>编辑功能权限</DialogTitle>
            <DialogDescription>{editing?.displayName} · {editing?.email}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {GRANTABLE.map((fn) => (
              <label key={fn.id} className="flex cursor-pointer items-start gap-2 rounded-md border border-sand-200 p-2 hover:bg-sand-50">
                <Checkbox
                  checked={editFunctions.includes(fn.id)}
                  onCheckedChange={(v) => setEditFunctions((prev) => toggleFunction(prev, fn.id, v === true))}
                />
                <span>
                  <span className="block text-caption font-medium text-sand-800">{fn.label}</span>
                  <span className="block text-micro text-sand-500">{fn.description}</span>
                </span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>取消</Button>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={submitEdit}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}

/** Ids an admin may grant, exported for tests and callers that render legends. */
export const GRANTABLE_FUNCTION_IDS = grantableFunctionIds()
