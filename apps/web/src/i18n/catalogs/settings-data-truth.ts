import { defineMessages } from '../types'

/** Settings states that are intentionally unavailable until their backend exists. */
export default defineMessages({
  zh: {
    'settings-data-truth.complianceNotConfiguredStatus': '暂未接入',
    'settings-data-truth.complianceNotConfiguredDescription': '合规开关接口暂未接入，当前不会保存这些变更。下一步：由管理员配置对应租户策略后再启用。',
    'settings-data-truth.dataUnavailableDescription': '认证与备案状态 · 当前租户暂无已接入凭证',
    'settings-data-truth.certificateUnavailable': '证书查询暂未接入',
    'settings-data-truth.dataUnavailable': '暂无已接入的合规凭证，无法确认签署、评估或备案状态。',
    'settings-data-truth.auditUnavailableDescription': '审计日志接口暂未接入，当前租户没有可导出的日志数据',
    'settings-data-truth.auditExportUnavailable': '日志导出暂未接入',
    'settings-data-truth.auditUnavailable': '审计日志接口暂未接入；下一步：由管理员配置审计日志读取与导出能力。',
    'settings-data-truth.smtpEmptyDetail.0': '当前租户暂无邮箱连接',
    'settings-data-truth.smtpEmptyDetail.1': '下一步：点击「立即连接」配置 SMTP / IMAP',
  },
  en: {
    'settings-data-truth.complianceNotConfiguredStatus': 'Not connected',
    'settings-data-truth.complianceNotConfiguredDescription': 'Compliance switch APIs are not connected, so these changes are not saved. Next step: an administrator must configure the tenant policies before enabling them.',
    'settings-data-truth.dataUnavailableDescription': 'Certification and filing status · No connected credentials for this tenant',
    'settings-data-truth.certificateUnavailable': 'Certificate lookup unavailable',
    'settings-data-truth.dataUnavailable': 'No compliance credentials are connected, so signing, assessment, or filing status cannot be confirmed.',
    'settings-data-truth.auditUnavailableDescription': 'Audit log API is not connected; this tenant has no exportable log data',
    'settings-data-truth.auditExportUnavailable': 'Log export unavailable',
    'settings-data-truth.auditUnavailable': 'Audit log API is not connected; next step: an administrator must configure audit log read and export capability.',
    'settings-data-truth.smtpEmptyDetail.0': 'No mailbox is connected for this tenant',
    'settings-data-truth.smtpEmptyDetail.1': 'Next step: click “Connect now” to configure SMTP / IMAP',
  },
})
