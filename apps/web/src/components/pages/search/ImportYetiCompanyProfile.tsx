import { useState, type ReactNode } from "react"
import { useLanguage } from "@/i18n/LanguageProvider"
import type { TranslationKey } from "@/i18n/types"

import type {
  CompanyTradeDetailDto,
  CompanyTradeDetailEnvelopeDto,
  ImportYetiHsCodeNodeDto,
  ImportYetiProfileRowDto,
  SafeProviderValueDto,
} from "@/lib/search-leads/client"

export interface ImportYetiCompanyProfileProps {
  detail: CompanyTradeDetailDto
  cacheState?: CompanyTradeDetailEnvelopeDto["cacheState"]
  fetchedAt?: string
  requestCost?: number
}

const CACHE_LABEL_KEYS = new Map<string, TranslationKey>(Object.entries({
  miss: "search.cacheMiss",
  durable_hit: "search.cacheDurableHit",
  idempotency_hit: "search.cacheIdempotencyHit",
}))

const numberFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 20 })

export function ImportYetiCompanyProfile({
  detail,
  cacheState,
  fetchedAt,
  requestCost,
}: ImportYetiCompanyProfileProps) {
  const { t, number, locale } = useLanguage()
  const { profile } = detail
  const summary = profile.shipmentSummary
  const activeYears = detail.activeYears ?? summary.activeYears
  const monthsSinceLatestShipment = detail.monthsSinceLastShipment ?? summary.monthsSinceLastShipment
  const cacheLabelKey = cacheState ? CACHE_LABEL_KEYS.get(cacheState) : undefined

  return (
    <article className="space-y-4" aria-label={t('search.customsCompanyProfile')}>
      {detail.salesBrief && <SalesBrief brief={detail.salesBrief} />}

      <CollapsibleSection label={t('search.rawCustomsData')}>
        <div className="space-y-4 rounded-lg border border-sand-200 bg-sand-50/40 p-3">
      <section>
        <h2 className="text-sm font-semibold text-pine-900">{t('search.companyOverview')}</h2>
        <KeyValueList entries={[
          [t('search.companyIdentifier'), detail.slug],
          [t('search.firstShipment'), detail.firstShipmentDate ?? summary.firstShipmentDate],
          [t('search.latestShipment'), detail.lastShipmentDate ?? summary.lastShipmentDate],
          [t('search.activeYears'), activeYears, t(activeYears === 1 ? 'search.yearUnitOne' : 'search.yearUnit')],
          [t('search.monthsSinceLatestShipment'), monthsSinceLatestShipment, t(monthsSinceLatestShipment === 1 ? 'search.monthUnitOne' : 'search.monthUnit')],
          [t('search.trend'), detail.trend ?? summary.trend],
          [t('search.recent12MonthAverage'), detail.monthlyTeuRecent ?? summary.monthlyTeuRecent, " TEU"],
          [t('search.prior12MonthAverage'), detail.monthlyTeuPrior ?? summary.monthlyTeuPrior, " TEU"],
          [t('search.totalShipments'), detail.totalShipments ?? summary.totalShipments],
          [t('search.chinaSourcingShare'), detail.chinaShipmentSharePct ?? summary.chinaShipmentSharePct, "%"],
          [t('search.hasNewSupplier'), detail.newSupplierSignal],
        ]} />
      </section>

      {profile.identity && (
        <section>
          <h2 className="text-sm font-semibold text-pine-900">{t('search.companyIdentity')}</h2>
          <KeyValueList entries={[
            [t('search.name'), profile.identity.title],
            [t('search.aliases'), profile.identity.aliases.join(locale === 'zh' ? "、" : ", ")],
            [t('search.country'), profile.identity.country],
            [t('search.countryCode'), profile.identity.countryCode],
          ]} />
        </section>
      )}

      {profile.contacts && (
        <section>
          <h2 className="text-sm font-semibold text-pine-900">{t('search.contactDetails')}</h2>
          <KeyValueList entries={[
            [t('search.address'), profile.contacts.address],
            [t('search.standardAddress'), profile.contacts.addressPlain],
            [t('search.website'), profile.contacts.website],
            [t('search.phone'), profile.contacts.phoneNumber],
          ]} />
          {profile.contacts.otherWebsites.length > 0 && (
            <FieldGroup label={t('search.otherWebsites')}>
              <ol className="space-y-2">
                {profile.contacts.otherWebsites.map((website, index) => (
                  <li key={`${website.website ?? "website"}-${index}`}>
                    <KeyValueList entries={[
                      [t('search.website'), website.website],
                      [t('search.frequency'), website.frequency],
                    ]} />
                    <SafeRecord value={website.additionalFields} />
                  </li>
                ))}
              </ol>
            </FieldGroup>
          )}
          {profile.contacts.otherAddresses.length > 0 && (
            <FieldGroup label={t('search.otherAddresses')}>
              <ol className="space-y-2">
                {profile.contacts.otherAddresses.map((address, index) => (
                  <li key={`address-${index}`}><SafeRecord value={address} /></li>
                ))}
              </ol>
            </FieldGroup>
          )}
          {profile.contacts.contactInfo !== undefined && (
            <FieldGroup label={t('search.additionalContactDetails')}><SafeValueTree value={profile.contacts.contactInfo} /></FieldGroup>
          )}
        </section>
      )}

      <CollapsibleSection label={t('search.hsCodes')}>
        <ol className="space-y-2">
          {profile.hsCodes.map((node, index) => (
            <li key={`${node.hsCode ?? "hs-code"}-${index}`}><HsCodeNode node={node} /></li>
          ))}
        </ol>
      </CollapsibleSection>

      <CollapsibleSection label={t('search.suppliers')}>
        <ProfileRows rows={profile.suppliers} kind="supplier" />
      </CollapsibleSection>

      <CollapsibleSection label={t('search.tradingPartners')}>
        <ProfileRows rows={profile.tradingPartners} kind="partner" />
      </CollapsibleSection>

      <section>
        <h2 className="text-sm font-semibold text-pine-900">{t('search.logistics')}</h2>
        <SafeRecord value={profile.logistics} />
      </section>

      <CollapsibleSection label={t('search.additionalFields')}>
        <SafeRecord value={profile.additionalFields} />
      </CollapsibleSection>
        </div>
      </CollapsibleSection>

      <section aria-label={t('search.cacheAndRequestSource')} className="text-xs text-sand-600">
        <h2 className="text-sm font-semibold text-pine-900">{t('search.cacheAndRequestSource')}</h2>
        {cacheState && <p>{t('search.cacheStatus', { status: cacheLabelKey ? t(cacheLabelKey) : cacheState })}</p>}
        {cacheState === "durable_hit" || cacheState === "idempotency_hit" ? (
          <p>{t('search.cacheReadNoCredits')}</p>
        ) : requestCost !== undefined ? (
          <p>{t('search.requestCreditsUsed', { count: number(requestCost) })}</p>
        ) : null}
        {fetchedAt && <p>{t('search.dataFetchedAt', { time: fetchedAt })}</p>}
      </section>
    </article>
  )
}

function SalesBrief({ brief }: { brief: NonNullable<CompanyTradeDetailDto["salesBrief"]> }) {
  const { t } = useLanguage()
  return (
    <section className="space-y-4 rounded-xl border border-pine-200 bg-pine-50/60 p-4" aria-label={t('search.salesSnapshot')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-pine-900">{t('search.salesSnapshot')}</h2>
        <span className="rounded-full bg-white px-2 py-1 text-xs text-pine-700">
          {brief.source === "openai" ? t('search.aiCurated') : t('search.ruleCurated')}
        </span>
      </div>
      <p className="text-sm leading-6 text-sand-800">{brief.buyerSummary}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <BriefList title={t('search.purchaseSignals')} items={brief.purchaseSignals} />
        <BriefList title={t('search.keyProducts')} items={brief.productFocus} />
        <BriefList title={t('search.supplierInsights')} items={brief.supplierInsights} />
        <BriefList title={t('search.suggestedContacts')} items={brief.targetRoles} />
      </div>
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
        <h3 className="text-sm font-semibold text-amber-900">{t('search.recommendedApproach')}</h3>
        <p className="mt-1 text-sm leading-6 text-amber-950">{brief.outreachAngle}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <BriefList title={t('search.nextSteps')} items={brief.nextSteps} ordered />
        <BriefList title={t('search.cautions')} items={brief.cautions} />
      </div>
    </section>
  )
}

function BriefList({ title, items, ordered = false }: { title: string; items: string[]; ordered?: boolean }) {
  if (items.length === 0) return null
  const List = ordered ? "ol" : "ul"
  return (
    <section>
      <h3 className="text-sm font-semibold text-pine-900">{title}</h3>
      <List className={`mt-1 space-y-1 pl-5 text-sm leading-5 text-sand-700 ${ordered ? "list-decimal" : "list-disc"}`}>
        {items.map((item, index) => <li key={`${title}-${index}`}>{item}</li>)}
      </List>
    </section>
  )
}

function HsCodeNode({ node }: { node: ImportYetiHsCodeNodeDto }) {
  const { t } = useLanguage()
  const label = `HS ${node.hsCode ?? t('search.unknown')}`
  const content = (
    <>
      <KeyValueList entries={[
        [t('search.hsCodes'), node.hsCode],
        [t('search.shipments'), node.shipments],
        [t('search.recent12MonthShipments'), node.shipments12m],
        [t('search.weight'), node.weight],
        ["TEU", node.teu],
        [t('search.description'), node.description],
        [t('search.active'), node.isActive],
      ]} />
      <SafeRecord value={node.additionalFields} />
      {node.children.length > 0 && (
        <ol className="ml-4 space-y-2 border-l border-sand-200 pl-3">
          {node.children.map((child, index) => (
            <li key={`${child.hsCode ?? "hs-code"}-${index}`}><HsCodeNode node={child} /></li>
          ))}
        </ol>
      )}
    </>
  )

  return node.children.length > 0 ? (
    <CollapsibleSection label={label}>{content}</CollapsibleSection>
  ) : <section aria-label={label}>{content}</section>
}

function ProfileRows({ rows, kind }: { rows: ImportYetiProfileRowDto[]; kind: "supplier" | "partner" }) {
  const { t, number } = useLanguage()
  if (rows.length === 0) return <p className="text-sm text-sand-500">{t('search.noData')}</p>
  return (
    <ol className="space-y-3">
      {rows.map((row, index) => (
        <li key={`${row.name ?? kind}-${index}`}>
          <KeyValueList entries={[
            [t('search.name'), row.name],
            [t('search.country'), row.country],
            [t('search.shipments'), row.shipments],
            [t('search.recent12Months'), row.shipments12m === undefined ? undefined : t(
              row.shipments12m === 1 ? 'search.recent12MonthShipmentCountOne' : 'search.recent12MonthShipmentCount',
              { count: number(row.shipments12m) },
            )],
            [t('search.businessDuration'), row.businessLength],
            [t('search.new'), row.isNew],
          ]} />
          <SafeRecord value={row.additionalFields} />
        </li>
      ))}
    </ol>
  )
}

function CollapsibleSection({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        className="text-sm font-semibold text-pine-900 underline-offset-2 hover:underline"
        onClick={() => setOpen((current) => !current)}
      >
        {open ? t('search.collapseSection', { label }) : t('search.expandSection', { label })}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </section>
  )
}

function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return <section className="mt-2" aria-label={label}><h3 className="text-xs font-medium text-sand-700">{label}</h3>{children}</section>
}

type KeyValueEntry = readonly [string, string | number | boolean | undefined, string?]

function KeyValueList({ entries }: { entries: KeyValueEntry[] }) {
  const visibleEntries = entries.filter(
    (entry): entry is readonly [string, string | number | boolean, string?] => entry[1] !== undefined,
  )
  if (visibleEntries.length === 0) return null
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-sm">
      {visibleEntries.map(([label, value, suffix]) => (
        <div key={label} className="contents">
          <dt className="text-sand-500">{label}</dt>
          <dd>{formatKnownValue(value)}{suffix}</dd>
        </div>
      ))}
    </dl>
  )
}

function SafeRecord({ value }: { value: Record<string, SafeProviderValueDto> }) {
  return Object.keys(value).length > 0 ? <SafeValueTree value={value} /> : null
}

function SafeValueTree({ value }: { value: SafeProviderValueDto }) {
  const { t } = useLanguage()
  if (value === null) return <span>{t('search.unknown')}</span>
  if (typeof value !== "object") return <span>{formatKnownValue(value)}</span>
  if (Array.isArray(value)) {
    return <ol>{value.map((item, index) => <li key={index}><SafeValueTree value={item} /></li>)}</ol>
  }
  return (
    <dl>
      {Object.entries(value).map(([key, item]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd><SafeValueTree value={item} /></dd>
        </div>
      ))}
    </dl>
  )
}

function formatKnownValue(value: string | number | boolean): string {
  return typeof value === "number" ? formatNumber(value) : String(value)
}

function formatNumber(value: number): string {
  return numberFormatter.format(value)
}
