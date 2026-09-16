// 外发渠道开关（演示期）
//
// 当前产品只做 Email;LinkedIn / WhatsApp 暂不接入,统一在此隐藏其入口。
// 全站渠道入口(设置页连接卡、客户开发渠道图标、节奏可切换渠道等)都据此显隐,
// UI 上不暴露这个开关本身——用户只看到「只有 Email」的简洁界面。
//
// 后续接入时,把 'linkedin' / 'whatsapp' 加回下面数组即可一键恢复,无需改各处组件。
export const ENABLED_OUTBOUND_CHANNELS = ['email'] as const

export function isOutboundChannelEnabled(channel: string): boolean {
  return (ENABLED_OUTBOUND_CHANNELS as readonly string[]).includes(channel)
}
