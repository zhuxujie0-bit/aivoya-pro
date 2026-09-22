import { defineMessages } from '../types'

export default defineMessages({
  zh: {
    'cx-analytics.funnelRateNote': '阶段数值是所选时间窗内按 Lead 去重的真实事件量；转化率只计算上一步同一批 Lead 中进入下一步的比例。上一步没有 Lead 时显示“—”。',
    'cx-analytics.channelRateNote': '渠道数值保留所选时间窗内按 Lead 去重的真实事件量；打开、回复和询盘率只以该渠道本期真实发送的 Lead 为分母。无本期发送时比例显示“—”。平均首响只统计每个会话首条真实入站回复。',
    'cx-analytics.growthTrend': '增长趋势 · 近 {days} 天',
    'cx-analytics.noTrendEvents': '近 {days} 天没有可绘制的分析事件。',
    'cx-analytics.singleDayTrend': '近 {days} 天里只有 {date} 这一天有事件，数据点不足以画出趋势。当天各项：',
  },
  en: {
    'cx-analytics.funnelRateNote': 'Stage totals are actual events in the selected period, deduplicated by lead. Each conversion rate counts only leads from the previous-stage cohort that reached the next stage. “—” means the previous-stage cohort is empty.',
    'cx-analytics.channelRateNote': 'Channel totals preserve actual events in the selected period, deduplicated by lead. Open, reply, and inquiry rates use leads actually sent through that channel in the period as the denominator. “—” means there were no sends. Average first response counts only the first real inbound reply in each conversation.',
    'cx-analytics.growthTrend': 'Growth trend · Last {days} days',
    'cx-analytics.noTrendEvents': 'No analytics events are available to chart for the past {days} days.',
    'cx-analytics.singleDayTrend': 'Only {date} has events in the past {days} days — not enough points to plot a trend. That day:',
  },
})
