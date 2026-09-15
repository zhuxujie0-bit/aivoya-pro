// 两边的按钮都保留：Megaphone 是「加入触达活动」（本轮把它和"开发任务"区分开），
// Users 是「加入分组」（第 8 项，别人做的）。FolderPlus 在合并后已无使用者。
import { Megaphone, ShieldCheck, Users, UserRoundMinus, UserRoundPlus, X } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/i18n/LanguageProvider'

interface BatchBarProps {
  count: number
  verifying: boolean
  onVerify: () => void
  onAddToCampaign: () => void
  onAddToGroup: () => void
  onAssign: () => void
  onExport: () => void
  /** 只解除当前用户与线索的关系，线索仍留在线索广场。故意不叫 onDelete。 */
  onRemove: () => void
  onClear: () => void
  /** Hide the assign action when the signed-in user cannot reassign owners (non-admin). */
  showAssign?: boolean
}

/** 多选行后底部浮起批量条（leads.md §交互补充） */
export function BatchBar({ count, verifying, onVerify, onAddToCampaign, onAddToGroup, onAssign, onExport, onRemove, onClear, showAssign = true }: BatchBarProps) {
  const { t } = useLanguage()
  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 24, x: '-50%' }}
          animate={{ opacity: 1, y: 0, x: '-50%' }}
          exit={{ opacity: 0, y: 24, x: '-50%' }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="fixed bottom-6 left-1/2 z-30 flex items-center gap-2 rounded-xl border border-sand-200 bg-white px-4 py-2.5 shadow-overlay"
        >
          <span className="mr-1 text-body-sm font-semibold text-sand-900">
            {t('leads.selectedPrefix')}<span className="font-mono text-amber-600">{count}</span>{t(count === 1 ? 'leads.selectedOneSuffix' : 'leads.selectedSuffix')}
          </span>
          <Button
            size="sm"
            className="bg-pine-800 text-white hover:bg-pine-700"
            onClick={onVerify}
            disabled={verifying}
          >
            <ShieldCheck size={14} />
            {t(verifying ? 'leads.verifying' : 'leads.batchVerify')}
          </Button>
          {/*
            这个动作真正做的是「带着选中客户进入触达活动向导」，不是新建一个开发任务。
            「客户分组」还没做，等它上线时那才是另一个动作、另一个名字。
          */}
          <Button size="sm" variant="outline" onClick={onAddToCampaign} disabled={verifying}>
            <Megaphone size={14} />
            {t('leads.addToOutreachCampaign')}
          </Button>
          <Button size="sm" variant="outline" onClick={onAddToGroup} disabled={verifying}>
            <Users size={14} />
            {t('groups.addToGroup')}
          </Button>
          {showAssign && (
            <Button size="sm" variant="outline" onClick={onAssign} disabled={verifying}>
              <UserRoundPlus size={14} />
              {t('leads.assign')}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="text-sand-600" onClick={onExport} disabled={verifying}>
            {t('leads.export')}
          </Button>
          {/*
            这个动作只解除当前用户与线索的关系，线索仍留在线索广场，团队其他人不受影响。
            此前它叫「删除」、配红色和垃圾桶图标，在陈述一个不会发生的后果。「删除」一词
            留给将来真正的全局删除（从线索库移除），届时需要管理员权限并留痕。
          */}
          <Button size="sm" variant="ghost" className="text-sand-600" onClick={onRemove} disabled={verifying}>
            <UserRoundMinus size={14} />
            {t('leads.removeFromMyLeads')}
          </Button>
          <button
            type="button"
            onClick={onClear}
            aria-label={t('leads.clearSelection')}
            className="ml-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sand-400 hover:bg-sand-100 hover:text-sand-700"
          >
            <X size={14} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
