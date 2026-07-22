import { motion } from 'framer-motion'
import { fmtNum } from '@/data/mock'

interface HeatRow {
  country: string
  iso: string
  reached: number
  replyRate: number
  inquiries: number
}

/** 市场热力（analytics.md §5 左卡：热力 bar 按询盘数 amber 填充） */
const HEAT_ROWS: readonly HeatRow[] = [
  { country: '德国', iso: 'DE', reached: 486, replyRate: 17.8, inquiries: 12 },
  { country: '美国', iso: 'US', reached: 512, replyRate: 19.4, inquiries: 8 },
  { country: '墨西哥', iso: 'MX', reached: 264, replyRate: 24.8, inquiries: 9 },
  { country: '阿联酋', iso: 'AE', reached: 200, replyRate: 22.5, inquiries: 9 },
  { country: '巴西', iso: 'BR', reached: 118, replyRate: 15.2, inquiries: 4 },
  { country: '波兰', iso: 'PL', reached: 148, replyRate: 14.1, inquiries: 3 },
  { country: '越南', iso: 'VN', reached: 132, replyRate: 11.8, inquiries: 2 },
]

export function MarketHeat() {
  const maxInq = Math.max(...HEAT_ROWS.map((r) => r.inquiries))
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr className="bg-sand-100">
          <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">国家</th>
          <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">触达</th>
          <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">回复率</th>
          <th className="px-2 py-2 text-right text-caption font-medium text-sand-600">询盘</th>
          <th className="rounded-r-md px-3 py-2 text-caption font-medium text-sand-600">热力</th>
        </tr>
      </thead>
      <tbody>
        {HEAT_ROWS.map((r, i) => (
          <motion.tr
            key={r.iso}
            initial={{ opacity: 0, y: 8 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.3, delay: i * 0.06, ease: [0.16, 1, 0.3, 1] }}
            className="border-b border-sand-200 transition-colors duration-fast last:border-0 hover:bg-sand-100"
          >
            <td className="px-3 py-2.5">
              <span className="inline-flex items-center gap-2">
                <span className="rounded bg-sand-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sand-600">
                  {r.iso}
                </span>
                <span className="text-body-sm font-medium text-sand-800">{r.country}</span>
              </span>
            </td>
            <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{fmtNum(r.reached)}</td>
            <td className="px-2 py-2.5 text-right font-mono text-body-sm text-sand-800">{r.replyRate.toFixed(1)}%</td>
            <td className="px-2 py-2.5 text-right font-mono text-body-sm font-medium text-sand-900">{r.inquiries}</td>
            <td className="w-[28%] px-3 py-2.5">
              <span className="block h-1.5 w-full overflow-hidden rounded-full bg-sand-200">
                <motion.span
                  className="block h-full rounded-full bg-amber-500"
                  initial={{ width: 0 }}
                  whileInView={{ width: `${(r.inquiries / maxInq) * 100}%` }}
                  viewport={{ once: true, amount: 0.4 }}
                  transition={{ duration: 0.7, delay: 0.1 + i * 0.06, ease: [0.16, 1, 0.3, 1] }}
                />
              </span>
            </td>
          </motion.tr>
        ))}
      </tbody>
    </table>
  )
}
