import { useMemo } from 'react'
import { ShieldCheck } from 'lucide-react'

import { SettingsSection } from './Section'
import { getSession, ownerSession } from '@/lib/team/session'

/**
 * Show the signed-in account and its effective access. Account administration
 * is not exposed until the corresponding production workflow is available.
 */
export function TeamSection() {
  const session = useMemo(() => getSession() ?? ownerSession(), [])
  const isAdmin = session.role === 'admin'
  const roleLabel = isAdmin ? '管理员' : '成员'
  const accessLabel = isAdmin ? '全部功能' : `已分配 ${session.functions.length} 项功能`

  return (
    <SettingsSection
      id="team"
      title="团队与权限"
      description="当前账户与功能权限"
    >
      <div className="flex items-center justify-between rounded-md border border-pine-200 bg-pine-50/50 p-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-pine-800 text-body-sm font-semibold text-white">
            {Array.from(session.displayName.trim())[0] ?? '?'}
          </span>
          <div>
            <p className="flex items-center gap-1.5 text-body-sm font-medium text-sand-900">
              {session.displayName}
              <span className="inline-flex items-center gap-1 rounded-full bg-pine-800 px-2 py-0.5 text-caption font-medium text-white">
                <ShieldCheck size={11} />
                {roleLabel}
              </span>
            </p>
            <p className="font-mono text-caption text-sand-500">{session.email}</p>
          </div>
        </div>
        <span className="text-caption text-sand-600">{accessLabel}</span>
      </div>

    </SettingsSection>
  )
}
