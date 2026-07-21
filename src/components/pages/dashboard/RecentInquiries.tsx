import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { ChannelIcon } from '@/components/shared'
import type { ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'

type InquiryStatus = '新询盘' | '跟进中' | '已报价'

interface Inquiry {
  id: string
  company: string
  country: string
  channel: ChannelKey
  channelLabel: string
  product: string
  summary: string
  time: string
  status: InquiryStatus
}

/** 最近询盘（dashboard.md §6：客户与 design.md §10 目标客户表口径一致） */
const INQUIRIES: readonly Inquiry[] = [
  {
    id: 'q1', company: 'Bayern Sitzsysteme GmbH', country: '德国',
    channel: 'email', channelLabel: 'Email',
    product: '座椅调角器精冲齿板', summary: '询问 DC04 钢齿板 MOQ 与交期，附图纸',
    time: '10 分钟前', status: '新询盘',
  },
  {
    id: 'q2', company: 'Aurora Casa Ltda', country: '巴西',
    channel: 'whatsapp', channelLabel: 'WhatsApp',
    product: '精冲模具定制服务', summary: '希望安排视频会议看厂',
    time: '2 小时前', status: '跟进中',
  },
  {
    id: 'q3', company: 'Meridian Automotive Interiors', country: '美国',
    channel: 'linkedin', channelLabel: 'LinkedIn',
    product: '安全带锁扣精冲组件', summary: '索取 IATF16949 证书与 PPAP 文件',
    time: '昨天 18:42', status: '已报价',
  },
  {
    id: 'q4', company: 'Rheinland Werkzeugbau AG', country: '德国',
    channel: 'email', channelLabel: 'Email',
    product: '精冲模具定制服务', summary: '询问复杂齿形模具开发周期与报价',
    time: '昨天 16:05', status: '跟进中',
  },
  {
    id: 'q5', company: 'Grupo Norteño Autopartes', country: '墨西哥',
    channel: 'whatsapp', channelLabel: 'WhatsApp',
    product: '新能源电池连接排（铜铝排）', summary: '咨询铜铝排 MOQ 与样品交付周期',
    time: '3 天前', status: '已报价',
  },
]

const STATUS_STYLES: Record<InquiryStatus, string> = {
  新询盘: 'bg-amber-100 text-amber-600',
  跟进中: 'bg-pine-100 text-pine-700',
  已报价: 'bg-success-bg text-success',
}

const HEADERS = ['客户', '渠道', '意向产品', '摘要', '时间', '状态'] as const

/** 最近询盘迷你表格（design.md §7.8 表格规范，5 行，点击行进 /inbox） */
export function RecentInquiries() {
  const navigate = useNavigate()
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-left">
        <thead>
          <tr className="bg-sand-100">
            {HEADERS.map((h) => (
              <th
                key={h}
                className={cn(
                  'px-4 py-2.5 text-caption font-medium text-sand-600 first:pl-5 last:pr-5',
                  h === '状态' && 'text-right',
                )}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {INQUIRIES.map((q, i) => (
            <motion.tr
              key={q.id}
              initial={{ opacity: 0, y: 8 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 0.3, delay: i * 0.05, ease: [0.16, 1, 0.3, 1] }}
              onClick={() => navigate('/inbox')}
              className="cursor-pointer border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100"
            >
              <td className="h-[52px] px-4 pl-5">
                <p className="text-body-sm font-semibold text-sand-900">{q.company}</p>
                <p className="text-caption text-sand-500">{q.country}</p>
              </td>
              <td className="px-4">
                <span className="inline-flex items-center gap-1.5 text-body-sm text-sand-700">
                  <ChannelIcon channel={q.channel} size={14} />
                  {q.channelLabel}
                </span>
              </td>
              <td className="max-w-[160px] truncate px-4 text-body-sm text-sand-800">{q.product}</td>
              <td className="max-w-[240px] truncate px-4 text-caption text-sand-600" title={q.summary}>
                {q.summary}
              </td>
              <td className="whitespace-nowrap px-4 text-caption text-sand-500">{q.time}</td>
              <td className="px-4 pr-5 text-right">
                <motion.span
                  initial={{ scale: 0.8, opacity: 0 }}
                  whileInView={{ scale: 1, opacity: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.3, delay: 0.15 + i * 0.05, ease: [0.34, 1.56, 0.64, 1] }}
                  className={cn('inline-block rounded-full px-2 py-0.5 text-caption font-medium', STATUS_STYLES[q.status])}
                >
                  {q.status}
                </motion.span>
              </td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
