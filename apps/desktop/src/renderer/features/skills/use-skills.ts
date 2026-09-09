import { useEffect, useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import type { SkillDescriptor } from '../../../shared/skills.js'

/**
 * 采集技能清单。
 *
 * 界面从这里取平台标签、图标与能力，不再各自硬编码——此前同一份信息在
 * TasksPage / PlanEditor / LeadPoolPage / BrowserPane / ipc.ts 有五份互不同步的副本。
 *
 * 现在背后是内置静态注册表；之后换成从技能目录发现时，这个 hook 与它的调用方都不用改。
 */
export function useSkills(bridge: AivoyaDesktopBridge): {
  readonly skills: readonly SkillDescriptor[]
  readonly loading: boolean
} {
  const [skills, setSkills] = useState<readonly SkillDescriptor[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void bridge.skills.list()
      .then((result) => { if (!cancelled) setSkills(result.skills) })
      // 技能清单拿不到时保持空列表：调用方据此显示空态，而不是崩在渲染里。
      .catch(() => { if (!cancelled) setSkills([]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [bridge])

  return { skills, loading }
}

/** 按 id 取技能标签，取不到时回落到 id 本身——加了新平台也不会显示成空白。 */
export function skillLabel(skills: readonly SkillDescriptor[], id: string, short = false): string {
  const skill = skills.find((item) => item.id === id)
  if (!skill) return id
  return short ? skill.shortLabel : skill.label
}
