import { defineMessages } from '../types'

export default defineMessages({
  zh: {
    'cx-assets.pendingSubmissionNotice': '上次请求可能已被接收。恢复时会继续使用原操作号，避免重复生成；关闭窗口不会取消后台任务。',
    'cx-assets.recoverSubmission': '恢复上次提交',
    'cx-assets.textGroundedModeNotice': '纯文字资料模式（TEXT_GROUNDED）：将根据已解析知识生成概念视觉，不代表产品实拍或认证外观。',
    'cx-assets.generatedVisualDisclaimer': '手册中的生成图片均为 AI 概念视觉，不代表产品实拍、认证或已核验外观。',
  },
  en: {
    'cx-assets.pendingSubmissionNotice': 'The previous request may already have been accepted. Recovery reuses its operation ID to avoid duplicate generation. Closing this window does not cancel the task.',
    'cx-assets.recoverSubmission': 'Recover previous submission',
    'cx-assets.textGroundedModeNotice': 'Text-only mode (TEXT_GROUNDED): a conceptual visual will be generated from parsed knowledge. It does not represent a product photograph or certified appearance.',
    'cx-assets.generatedVisualDisclaimer': 'Images generated for this manual are AI conceptual visuals. They do not represent product photographs, certifications, or verified appearance.',
  },
})
