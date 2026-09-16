import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { Database, ServerCog } from 'lucide-react'
import {
  buildBuyerProviderReadiness,
  type BuyerProviderKey,
} from '@/lib/buyer-intelligence'
import { publicProviderLabel } from '@/lib/user-facing-provider-labels'
import { cn } from '@/lib/utils'
import { isOutboundChannelEnabled } from '@/config/channel-flags'
import { SettingsSection } from './Section'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const PROVIDER_ICONS: Record<BuyerProviderKey, typeof Database> = {
  importyeti: Database,
  apollo: Database,
  google: Database,
  linkedin: Database,
}

const PROVIDER_LABEL_KEYS: Record<string, TranslationKey> = {
  importyeti: 'settings.buyer.provider.importyeti',
  apollo: 'settings.buyer.provider.apollo',
  google: 'settings.buyer.provider.google',
  linkedin: 'settings.buyer.provider.linkedin',
}

const PROVIDER_STATE_KEYS: Record<string, TranslationKey> = {
  'importyeti:demo': 'settings.buyer.state.demoReady',
  'importyeti:live-ready': 'settings.buyer.state.liveReady',
  'importyeti:backend-required': 'settings.buyer.state.backendRequired',
  'importyeti:not-configured': 'settings.buyer.state.needsConfig',
  'apollo:manual': 'settings.buyer.state.manualReady',
  'apollo:live-ready': 'settings.buyer.state.liveReady',
  'apollo:backend-required': 'settings.buyer.state.backendRequired',
  'apollo:not-configured': 'settings.buyer.state.needsConfig',
  'google:manual': 'settings.buyer.state.manualQueryReady',
  'google:backend-required': 'settings.buyer.state.compliantBackendRequired',
  'linkedin:manual': 'settings.buyer.state.manualSearchReady',
  'linkedin:backend-required': 'settings.buyer.state.compliantBackendRequired',
}

export function BuyerIntelligenceProviderSection() {
  const { t } = useLanguage()
  const providerStatus = useMemo(() => buildBuyerProviderReadiness({
    runtime: 'browser',
    env: readBrowserProviderEnv(),
  }), [])
  const bridgeState = useMemo(() => classifyBuyerProviderBridge({
    hasBackendBaseUrl: Boolean(readBrowserProviderEnv().API_BASE_URL),
  }), [])

  return (
    <SettingsSection
      id="buyer-intelligence"
      title={t('settings.buyer.title')}
      description={t('settings.buyer.description')}
    >
      <div className="grid gap-3 md:grid-cols-2">
        {providerStatus.filter((provider) => provider.key === 'linkedin' ? isOutboundChannelEnabled('linkedin') : true).map((provider, index) => {
          const Icon = PROVIDER_ICONS[provider.key]
          const stateLookup = `${provider.key}:${provider.mode}`
          return (
            <motion.article
              key={provider.key}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.35, delay: (index % 2) * 0.06, ease: EASE }}
              className="rounded-lg border border-sand-200 bg-white p-4 shadow-card"
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                    provider.tone === 'success' ? 'bg-pine-50 text-pine-700' : 'bg-amber-50 text-amber-700',
                  )}
                >
                  <Icon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-body-sm font-semibold text-sand-900">
                      {Object.hasOwn(PROVIDER_LABEL_KEYS, provider.key)
                        ? t(PROVIDER_LABEL_KEYS[provider.key])
                        : publicProviderLabel(provider.key)}
                    </p>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-caption font-semibold',
                        provider.tone === 'success' ? 'bg-success-bg text-success' : 'bg-amber-100 text-amber-700',
                      )}
                    >
                      {Object.hasOwn(PROVIDER_STATE_KEYS, stateLookup)
                        ? t(PROVIDER_STATE_KEYS[stateLookup])
                        : provider.stateLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-caption text-sand-600">{t('settings.buyer.managedConnection')}</p>
                  <p className="mt-2 text-caption text-sand-500">
                    {provider.tone === 'success' ? t('settings.buyer.ready') : t('settings.buyer.configureServer')}
                  </p>
                </div>
              </div>
            </motion.article>
          )
        })}
      </div>

      <div className="mt-4 rounded-lg border border-sand-200 bg-sand-50 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
              <ServerCog size={15} />
              {t('settings.buyer.bridgeTitle')}
            </p>
            <p className="mt-1 text-caption text-sand-600">
              {t('settings.buyer.bridgeDescription')}
            </p>
          </div>
          <span className={cn(
            'rounded-full px-2.5 py-1 text-caption font-semibold',
            bridgeState.canUseLive ? 'bg-success-bg text-success' : 'bg-amber-100 text-amber-700',
          )}
          >
            {t(bridgeState.canUseLive ? 'settings.buyer.backendConnected' : 'settings.buyer.waitingBackend')}
          </span>
        </div>
      </div>
    </SettingsSection>
  )
}

function readBrowserProviderEnv() {
  const env = import.meta.env as Record<string, string | undefined>
  return {
    TRADE_DATA_PROVIDER: env.VITE_TRADE_DATA_PROVIDER ?? 'manual',
    CONTACT_DATA_PROVIDER: env.VITE_CONTACT_DATA_PROVIDER ?? 'manual',
    WEB_RESEARCH_PROVIDER: env.VITE_WEB_RESEARCH_PROVIDER ?? 'manual',
    PROFESSIONAL_NETWORK_PROVIDER: env.VITE_PROFESSIONAL_NETWORK_PROVIDER ?? 'manual',
    API_BASE_URL: env.VITE_API_BASE_URL ?? '',
  }
}

function classifyBuyerProviderBridge(input: { hasBackendBaseUrl: boolean }) {
  return { canUseLive: input.hasBackendBaseUrl }
}
