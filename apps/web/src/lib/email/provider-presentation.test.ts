import { expect, it } from 'vitest'
import { EMAIL_PROVIDER_PRESETS } from '@/server/email-service'
import { translate } from '@/i18n/translate'
import type { EmailProviderPreset } from './client'
import { emailProviderText } from './provider-presentation'

it('preserves every canonical Chinese preset and renders its English labels and instructions', () => {
  for (const provider of EMAIL_PROVIDER_PRESETS) {
    for (const field of ['label', 'instructions'] as const) {
      expect(emailProviderText(provider, field, (key) => translate('zh', key))).toBe(provider[field])
      expect(emailProviderText(provider, field, (key) => translate('en', key))).not.toMatch(/[\p{Script=Han}]/u)
    }
  }
})

it.each(['future-provider', 'constructor', '__proto__'])('preserves an unknown preset %s even when its text matches a known local label', (id) => {
  const source = { id, label: '阿里企业邮箱', instructions: '客户提供的说明' } as Pick<EmailProviderPreset, 'id' | 'label' | 'instructions'>
  expect(emailProviderText(source, 'label', (key) => translate('en', key))).toBe(source.label)
  expect(emailProviderText(source, 'instructions', (key) => translate('en', key))).toBe(source.instructions)
})
