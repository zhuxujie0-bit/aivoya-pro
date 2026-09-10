import type { EmailProviderPreset } from './client'
import type { TranslationKey } from '@/i18n/types'

// These IDs identify the app's fixed email configuration presets. Account names
// and unknown/provider-supplied presets keep their source values.
const PRESET_KEYS: Record<string, { label: TranslationKey; instructions: TranslationKey }> = {
  'alibaba-mail': { label: 'settings.email.preset.alibaba-mail.label', instructions: 'settings.email.preset.alibaba-mail.instructions' },
  'tencent-exmail': { label: 'settings.email.preset.tencent-exmail.label', instructions: 'settings.email.preset.tencent-exmail.instructions' },
  'tencent-qq-mail': { label: 'settings.email.preset.tencent-qq-mail.label', instructions: 'settings.email.preset.tencent-qq-mail.instructions' },
  'netease-mail': { label: 'settings.email.preset.netease-mail.label', instructions: 'settings.email.preset.netease-mail.instructions' },
  'gmail': { label: 'settings.email.preset.gmail.label', instructions: 'settings.email.preset.gmail.instructions' },
  'outlook': { label: 'settings.email.preset.outlook.label', instructions: 'settings.email.preset.outlook.instructions' },
  'custom-smtp': { label: 'settings.email.preset.custom-smtp.label', instructions: 'settings.email.preset.custom-smtp.instructions' },
}

export function emailProviderText(provider: Pick<EmailProviderPreset, 'id' | 'label' | 'instructions'>, field: 'label' | 'instructions', t: (key: TranslationKey) => string): string {
  return Object.hasOwn(PRESET_KEYS, provider.id) ? t(PRESET_KEYS[provider.id][field]) : provider[field]
}
