import { useState, type ReactNode } from "react"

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

const numberFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 20 })

export function ImportYetiCompanyProfile({
  detail,
  cacheState,
  fetchedAt,
  requestCost,
}: ImportYetiCompanyProfileProps) {
  const { profile } = detail
  const summary = profile.shipmentSummary

  return (
    <article className="space-y-4" aria-label="ImportYeti 企业档案">
      {detail.salesBrief && <SalesBrief brief={detail.salesBrief} />}

      <CollapsibleSection label="原始海关数据">
        <div className="space-y-4 rounded-lg border border-sand-200 bg-sand-50/40 p-3">
      <section>
        <h2 className="text-sm font-semibold text-pine-900">企业概览</h2>
        <KeyValueList entries={[
          ["企业标识", detail.slug],
          ["首次提单", detail.firstShipmentDate ?? summary.firstShipmentDate],
          ["最近提单", detail.lastShipmentDate ?? summary.lastShipmentDate],
          ["活跃年数", detail.activeYears ?? summary.activeYears, "年"],
          ["距最近提单", detail.monthsSinceLastShipment ?? summary.monthsSinceLastShipment, "个月"],
          ["趋势", detail.trend ?? summary.trend],
          ["近12月月均", detail.monthlyTeuRecent ?? summary.monthlyTeuRecent, " TEU"],
          ["前12月月均", detail.monthlyTeuPrior ?? summary.monthlyTeuPrior, " TEU"],
          ["总提单", detail.totalShipments ?? summary.totalShipments],
          ["中国采购占比", detail.chinaShipmentSharePct ?? summary.chinaShipmentSharePct, "%"],
          ["有新增供应商", detail.newSupplierSignal],
        ]} />
      </section>

      {profile.identity && (
        <section>
          <h2 className="text-sm font-semibold text-pine-900">企业身份</h2>
          <KeyValueList entries={[
            ["名称", profile.identity.title],
            ["别名", profile.identity.aliases.join("、")],
            ["国家", profile.identity.country],
            ["国家代码", profile.identity.countryCode],
          ]} />
        </section>
      )}

      {profile.contacts && (
        <section>
          <h2 className="text-sm font-semibold text-pine-900">联系方式</h2>
          <KeyValueList entries={[
            ["地址", profile.contacts.address],
            ["标准地址", profile.contacts.addressPlain],
            ["网站", profile.contacts.website],
            ["电话", profile.contacts.phoneNumber],
          ]} />
          {profile.contacts.otherWebsites.length > 0 && (
            <FieldGroup label="其他网站">
              <ol className="space-y-2">
                {profile.contacts.otherWebsites.map((website, index) => (
                  <li key={`${website.website ?? "website"}-${index}`}>
                    <KeyValueList entries={[
                      ["网站", website.website],
                      ["频率", website.frequency],
                    ]} />
                    <SafeRecord value={website.additionalFields} />
                  </li>
                ))}
              </ol>
            </FieldGroup>
          )}
          {profile.contacts.otherAddresses.length > 0 && (
            <FieldGroup label="其他地址">
              <ol className="space-y-2">
                {profile.contacts.otherAddresses.map((address, index) => (
                  <li key={`address-${index}`}><SafeRecord value={address} /></li>
                ))}
              </ol>
            </FieldGroup>
          )}
          {profile.contacts.contactInfo !== undefined && (
            <FieldGroup label="联系补充"><SafeValueTree value={profile.contacts.contactInfo} /></FieldGroup>
          )}
        </section>
      )}

      <CollapsibleSection label="HS 编码">
        <ol className="space-y-2">
          {profile.hsCodes.map((node, index) => (
            <li key={`${node.hsCode ?? "hs-code"}-${index}`}><HsCodeNode node={node} /></li>
          ))}
        </ol>
      </CollapsibleSection>

      <CollapsibleSection label="供应商">
        <ProfileRows rows={profile.suppliers} kind="supplier" />
      </CollapsibleSection>

      <CollapsibleSection label="贸易伙伴">
        <ProfileRows rows={profile.tradingPartners} kind="partner" />
      </CollapsibleSection>

      <section>
        <h2 className="text-sm font-semibold text-pine-900">物流</h2>
        <SafeRecord value={profile.logistics} />
      </section>

      <CollapsibleSection label="附加字段">
        <SafeRecord value={profile.additionalFields} />
      </CollapsibleSection>
        </div>
      </CollapsibleSection>

      <section aria-label="缓存与请求来源" className="text-xs text-sand-600">
        <h2 className="text-sm font-semibold text-pine-900">缓存与请求来源</h2>
        {cacheState && <p>缓存状态：{cacheLabel(cacheState)}</p>}
        {cacheState === "durable_hit" || cacheState === "idempotency_hit" ? (
          <p>缓存读取不消耗 credits。</p>
        ) : requestCost !== undefined ? (
          <p>本次读取消耗 {formatNumber(requestCost)} credits。</p>
        ) : null}
        {fetchedAt && <p>数据获取时间：{fetchedAt}</p>}
      </section>
    </article>
  )
}

function SalesBrief({ brief }: { brief: NonNullable<CompanyTradeDetailDto["salesBrief"]> }) {
  return (
    <section className="space-y-4 rounded-xl border border-pine-200 bg-pine-50/60 p-4" aria-label="销售速览">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-pine-900">销售速览</h2>
        <span className="rounded-full bg-white px-2 py-1 text-xs text-pine-700">
          {brief.source === "openai" ? "AI 整理" : "规则整理"}
        </span>
      </div>
      <p className="text-sm leading-6 text-sand-800">{brief.buyerSummary}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <BriefList title="采购信号" items={brief.purchaseSignals} />
        <BriefList title="重点产品" items={brief.productFocus} />
        <BriefList title="供应商洞察" items={brief.supplierInsights} />
        <BriefList title="建议联系人" items={brief.targetRoles} />
      </div>
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
        <h3 className="text-sm font-semibold text-amber-900">推荐切入方式</h3>
        <p className="mt-1 text-sm leading-6 text-amber-950">{brief.outreachAngle}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <BriefList title="下一步" items={brief.nextSteps} ordered />
        <BriefList title="注意事项" items={brief.cautions} />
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
  const label = `HS ${node.hsCode ?? "未知"}`
  const content = (
    <>
      <KeyValueList entries={[
        ["HS 编码", node.hsCode],
        ["提单", node.shipments],
        ["近12月提单", node.shipments12m],
        ["重量", node.weight],
        ["TEU", node.teu],
        ["描述", node.description],
        ["活跃", node.isActive],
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
  if (rows.length === 0) return <p className="text-sm text-sand-500">暂无数据</p>
  return (
    <ol className="space-y-3">
      {rows.map((row, index) => (
        <li key={`${row.name ?? kind}-${index}`}>
          <KeyValueList entries={[
            ["名称", row.name],
            ["国家", row.country],
            ["提单", row.shipments],
            ["近12月", row.shipments12m === undefined ? undefined : `近12月 ${formatNumber(row.shipments12m)} 票`],
            ["业务时长", row.businessLength],
            ["新增", row.isNew],
          ]} />
          <SafeRecord value={row.additionalFields} />
        </li>
      ))}
    </ol>
  )
}

function CollapsibleSection({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        className="text-sm font-semibold text-pine-900 underline-offset-2 hover:underline"
        onClick={() => setOpen((current) => !current)}
      >
        {open ? `收起${label}` : `展开${label}`}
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
  if (value === null) return <span>未知</span>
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

function cacheLabel(cacheState: NonNullable<CompanyTradeDetailEnvelopeDto["cacheState"]>): string {
  return {
    miss: "未命中缓存",
    durable_hit: "持久缓存命中",
    idempotency_hit: "幂等缓存命中",
  }[cacheState]
}
