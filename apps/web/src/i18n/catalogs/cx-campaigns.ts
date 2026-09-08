import { defineMessages } from '../types'

export default defineMessages({
  zh: {
    'cx-campaigns.waitingAuthorization': '等待授权',
    'cx-campaigns.currentRhythmNotExecutable': '当前发送节奏不可执行',
    'cx-campaigns.rhythmSavedCannotStart': '发送节奏已保存，但当前不可启动',
    'cx-campaigns.nonExecutableRhythmDescription': '共 {count} 个节点 · 不可执行渠道不会外发',
    'cx-campaigns.channelExecutionNotice': 'Email 可由 Campaign 执行器发送；LinkedIn / WhatsApp 节点会完整保存，但当前不会自动执行。',
  },
  en: {
    'cx-campaigns.waitingAuthorization': 'Awaiting approval',
    'cx-campaigns.currentRhythmNotExecutable': 'This sending sequence cannot run',
    'cx-campaigns.rhythmSavedCannotStart': 'Sequence saved, but the campaign cannot start',
    'cx-campaigns.nonExecutableRhythmDescription': '{count} steps · Unsupported channels will not be sent',
    'cx-campaigns.channelExecutionNotice': 'Campaigns can send Email steps. LinkedIn and WhatsApp steps are saved but are not executed yet.',
  },
})
