import { task3DossierEvidencePresentation, task3ProfilePresentation } from './task3-profile-presentation'
import { useEffect, useRef, useState, type ReactNode, useLayoutEffect, useMemo } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import {
  ArrowDownRight, ArrowUpRight, Building2, CalendarClock, Clipboard, Database, ExternalLink, Facebook, FileSearch,
  Globe, Instagram, Lightbulb, Linkedin, Mail, MailCheck, Minus, Music2, Phone, RefreshCw, Search, Send,
  Pencil, ShieldCheck, Ship, Truck, Twitter, Users, Youtube, type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import type { Customer } from '@/data/mock'
import { SectionCard, VerificationBadge } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { evaluateCampaignEmailEligibility } from '@/lib/campaign-eligibility'
import { useLanguage } from '@/i18n/LanguageProvider'
import { localErrorMessage } from '@/i18n/local-error'
import { originalText, type TranslationKey } from '@/i18n/types'
import { RESULT_PROFILES, type ContactInfo, type ResultProfile } from './data'
import type { BuyerDossierViewModel } from './buyer-workflow-adapter'
import type { CompanyTradeDetailDto, CompanyTradeDetailEnvelopeDto, CompanySocialLinksDto } from '@/lib/search-leads/client'
import type { PersistedContactDto } from '@/lib/search-leads/client'
import { extractLinkedInUrl, linkedinSearchUrl, normalizeExternalUrl } from './company-drawer-links'
import { ImportYetiCompanyProfile } from './ImportYetiCompanyProfile'
import { LeadBuyerReportPanel } from './LeadBuyerReport'
import { useLeadBuyerReport } from './use-lead-buyer-report'
import { task3DisplayResultsToProfiles, task3SearchResultToDisplayResult } from './task3-real-data-workflow'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  approveLinkedInOutreach, createLinkedInOutreach, enrichLinkedInContact, listLinkedInOutreach,
  rejectLinkedInOutreach, saveLinkedInPerson, searchLinkedInPeople, type LinkedInOutreachItemDto,
} from '@/lib/linkedin/client'

/** 公司社媒渠道展示顺序与图标（tiktok 无官方 lucide 图标，用音符代替） */
const SOCIAL_CHANNELS: ReadonlyArray<{ key: string; label: string; Icon: LucideIcon }> = [
  { key: 'linkedin', label: 'LinkedIn', Icon: Linkedin },
  { key: 'facebook', label: 'Facebook', Icon: Facebook },
  { key: 'instagram', label: 'Instagram', Icon: Instagram },
  { key: 'twitter', label: 'X', Icon: Twitter },
  { key: 'youtube', label: 'YouTube', Icon: Youtube },
  { key: 'tiktok', label: 'TikTok', Icon: Music2 },
]

/** 是否存在任意一个非空社媒链接（用于判断是否需要向 Outscraper 补全） */
function hasSocialLink(links: CompanySocialLinksDto | undefined | null): boolean {
  return !!links && SOCIAL_CHANNELS.some(({ key }) => {
    const value = links[key as keyof CompanySocialLinksDto]
    return typeof value === 'string' && value.trim().length > 0
  })
}

const TREND_META = new Map<string, { labelKey: TranslationKey; Icon: LucideIcon; className: string }>(Object.entries({
  increasing: { labelKey: 'search.importTrendIncreasing', Icon: ArrowUpRight, className: 'bg-success-bg text-success' },
  declining: { labelKey: 'search.importTrendDeclining', Icon: ArrowDownRight, className: 'bg-amber-100 text-amber-700' },
  steady: { labelKey: 'search.importTrendSteady', Icon: Minus, className: 'bg-sand-100 text-sand-600' },
}))

const LOCAL_SEARCH_ERROR_TAG = 'aivoya.search.localized-error'

type Translate = ReturnType<typeof useLanguage>['t']

const DRAWER_STAGE_KEYS: Record<Customer['stage'], TranslationKey> = {
  [originalText('新发现')]: 'leads.stageNew',
  [originalText('已验证')]: 'leads.stageVerified',
  [originalText('已触达')]: 'leads.stageContacted',
  [originalText('已回复')]: 'leads.stageReplied',
  [originalText('询盘中')]: 'leads.stageInquiry',
}

function formatShipmentDate(iso: string | undefined, t: Translate): string {
  if (!iso) return t('search.pendingConfirmation')
  const [y, m, d] = iso.split('-')
  return y && m && d ? t('search.fullDate', { year: y, month: Number(m), day: Number(d) }) : iso
}

function formatRecency(months: number | undefined, t: Translate): string {
  if (months === undefined) return ''
  if (months <= 1) return t('search.withinOneMonth')
  if (months < 12) return t('search.monthsAgo', { count: months })
  const years = Math.floor(months / 12)
  return t(years === 1 ? 'search.aboutOneYearAgo' : 'search.aboutYearsAgo', { count: years })
}

function toTradeDetailEnvelope(
  value: CompanyTradeDetailEnvelopeDto | CompanyTradeDetailDto,
): CompanyTradeDetailEnvelopeDto {
  return "profile" in value ? { detail: value } : value
}

function formatCapturedDate(iso: string | undefined, t: Translate): string {
  const match = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/u)
  return match
    ? t('search.fullDate', { year: match[1], month: Number(match[2]), day: Number(match[3]) })
    : t('search.timePendingConfirmation')
}

/** Whether the ImportYeti trade detail carries anything worth rendering (vs. an empty shell). */
function hasTradeDetailData(detail: CompanyTradeDetailDto | null): boolean {
  if (!detail) return false
  return Boolean(
    detail.lastShipmentDate || detail.trend || detail.activeYears !== undefined
    || detail.monthlyTeuRecent !== undefined || detail.totalShipments
    || (detail.suppliers && detail.suppliers.length > 0),
  )
}

const sectionVariants = {
  hidden: { opacity: 0, y: 10 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] as [number, number, number, number], delay: 0.07 * i },
  }),
}

interface CompanyDrawerProps {
  enableBuyerReport?: boolean
  customer: Customer | null
  presentations?: ReadonlyMap<string, SearchResultPresentation>
  dossierPresentations?: ReadonlyMap<string, BuyerDossierPresentation>
  open: boolean
  onOpenChange: (open: boolean) => void
  profiles?: Record<string, ResultProfile>
  dossiers?: Record<string, BuyerDossierViewModel>
  onAddLead?: (id: string) => void | Promise<void>
  onCreateCampaignDraft?: (id: string) => void | Promise<void>
  loadTradeDetail?: (slug: string, options?: { force?: boolean }) => Promise<CompanyTradeDetailEnvelopeDto | CompanyTradeDetailDto | null>
  onEnrichSocials?: (input: { domain: string; name?: string; force?: boolean }) => Promise<CompanySocialLinksDto | null>
  onRefreshContacts?: (leadId: string, options?: { force?: boolean }) => Promise<{ contacts: PersistedContactDto[]; totalContacts: number; skipped?: boolean; charged?: boolean }>
  loadContacts?: (leadId: string) => Promise<{ contacts: PersistedContactDto[]; totalContacts: number }>
  resolveTradeSlug?: (input: { name: string; website?: string; country?: string }) => Promise<string | null>
  refreshTradeDetail?: (slug: string, idempotencyKey: string) => Promise<CompanyTradeDetailEnvelopeDto | null>
  /**
   * 改联系人邮箱。只有线索池传这个（那里的 id 才是真实线索 id），搜索结果页不传，
   * 因此那边不会出现编辑入口。返回 true 表示已落库。
   */
  onUpdateContactEmail?: (leadId: string, email: string) => Promise<boolean>
  /** Optional footer override (receives the customer id); used by the Lead Pool. */
  footer?: (id: string) => ReactNode
  /**
   * 不渲染买家情报包 / 信号时间线 / AI 建议三块。客户库那边这三块目前只会显示
   * 「暂不可用」「尚无数据」「暂无有据可查的分析」——评不准、没数据的东西不如不给。
   * 组件代码全部保留,调用方不传这个开关时行为完全不变。
   */
  hideSpeculativeSections?: boolean
}

export interface SearchResultPresentation {
  countryLabel?: string
  primaryContactTitle?: string
}

export interface BuyerDossierPresentation {
  sourceBadge: string
  confidenceLabel: string
  freshnessLabel: string
  tradeMetrics: ReadonlyArray<{ label: string; value?: string; note?: string }>
  googleGroups: ReadonlyMap<string, { label: string; purposes: readonly string[] }>
}

/** 公司详情 Drawer（search.md Section 5：画像 / 联系人 / 信号时间线 / AI 建议） */
export function CompanyDrawer({
  enableBuyerReport = false,
  hideSpeculativeSections = false,
  customer,
  presentations,
  dossierPresentations,
  open,
  onOpenChange,
  profiles = RESULT_PROFILES,
  dossiers,
  onAddLead,
  onCreateCampaignDraft,
  loadTradeDetail,
  onEnrichSocials,
  onRefreshContacts,
  loadContacts,
  resolveTradeSlug,
  refreshTradeDetail,
  onUpdateContactEmail,
  footer,
}: CompanyDrawerProps) {
  const { t, locale } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const navigate = useNavigate()
  const [busyAction, setBusyAction] = useState<'lead' | 'campaign' | null>(null)
  const [enrichingContact, setEnrichingContact] = useState<string | null>(null)
  const [searchingContact, setSearchingContact] = useState<string | null>(null)
  const [peopleResults, setPeopleResults] = useState<Record<string, Array<{ publicId: string; fullName: string; headline: string; profileUrl: string }>>>({})
  const [savingPerson, setSavingPerson] = useState<string | null>(null)
  const [submittingApproval, setSubmittingApproval] = useState(false)
  const [submittedApprovals, setSubmittedApprovals] = useState<Record<string, boolean>>({})
  const [pendingOutreach, setPendingOutreach] = useState<LinkedInOutreachItemDto[]>([])
  const [outreachActionId, setOutreachActionId] = useState<string | null>(null)
  const [tradeDetail, setTradeDetail] = useState<CompanyTradeDetailEnvelopeDto | null>(null)
  const [tradeDetailState, setTradeDetailState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [refreshConfirmationOpen, setRefreshConfirmationOpen] = useState(false)
  const [refreshingTradeDetail, setRefreshingTradeDetail] = useState(false)
  const refreshIdempotencyKeyRef = useRef<string | null>(null)
  const [enrichedSocials, setEnrichedSocials] = useState<CompanySocialLinksDto | null>(null)
  const [dbSocials, setDbSocials] = useState<CompanySocialLinksDto | null>(null)
  const [socialEnrichmentStatus, setSocialEnrichmentStatus] = useState<'never_checked' | 'found' | 'no_match'>('never_checked')
  const [socialCheckedAt, setSocialCheckedAt] = useState<string | undefined>(undefined)
  const [socialRetryAt, setSocialRetryAt] = useState<string | undefined>(undefined)
  const [socialRefreshing, setSocialRefreshing] = useState(false)
  const [refreshedContacts, setRefreshedContacts] = useState<ContactInfo[] | null>(null)
  const [editingEmail, setEditingEmail] = useState<string | null>(null)
  const [emailDraft, setEmailDraft] = useState('')
  const [savingEmail, setSavingEmail] = useState(false)
  const [totalContacts, setTotalContacts] = useState(0)
  const [refreshingContacts, setRefreshingContacts] = useState(false)
  const [contactsReadState, setContactsReadState] = useState<'idle' | 'loading' | 'error'>('idle')
  const initialProfile = customer ? profiles[customer.id] : null
  const reportMode = enableBuyerReport && Boolean(initialProfile?.leadId)
  const buyerReport = useLeadBuyerReport(open && reportMode ? initialProfile?.leadId : undefined)
  const savedResult = buyerReport.data?.result
  const verificationFor = (channel: 'phone' | 'email' | 'reverseEvidence'): 'pass' | 'fail' | 'pending' => savedResult?.verification?.[channel] === 'verified' ? 'pass' : savedResult?.verification?.[channel] === 'undeliverable' ? 'fail' : 'pending'
  const savedProfile = useMemo(() => {
    if (!savedResult || !customer) return null
    const row = task3SearchResultToDisplayResult({ ...savedResult, id: customer.id })
    return task3DisplayResultsToProfiles([row])[customer.id]
  }, [savedResult, customer])
  const profile = savedProfile ?? initialProfile
  const profilePresentation = task3ProfilePresentation(profile, t)
  const dossier = customer ? dossiers?.[customer.id] : undefined
  const dossierEvidencePresentation = task3DossierEvidencePresentation(dossier, t)
  const presentation = customer ? presentations?.get(customer.id) : undefined
  const dossierPresentation = customer ? dossierPresentations?.get(customer.id) : undefined
  const dossierPresentationRef = useRef(dossierPresentation)
  useLayoutEffect(() => { dossierPresentationRef.current = dossierPresentation }, [dossierPresentation])
  const tradeContacts = tradeDetail?.detail?.profile.contacts
  const displayWebsite = firstUsableValue(
    profile?.website,
    tradeContacts?.website,
    ...((tradeContacts?.otherWebsites ?? []).map((entry) => entry.website)),
  )
  const displayAddress = firstUsableValue(profile?.city, tradeContacts?.addressPlain, tradeContacts?.address)
  const displayPhone = firstUsableValue(
    ...(profile?.contacts.map((contact) => contact.phone) ?? []),
    tradeContacts?.phoneNumber,
  )
  const websiteUrl = normalizeExternalUrl(displayWebsite ?? '')
  const linkedinContact = profile?.contacts.find((c) => c.channel === 'linkedin')
  const linkedinContactUrl = linkedinContact ? extractLinkedInUrl(linkedinContact.value) : null
  const tradeSlug = profile?.importYetiSlug
  const tradeSnapshot = profile?.tradeSnapshot
  // main 新增：买家情报报告里的联系人优先于抓取来的联系人。
  const reportContacts: ContactInfo[] | undefined = savedResult?.contacts?.map(contact => ({ name: contact.fullName, title: contact.title || '', channel: contact.email ? 'email' : 'linkedin', value: contact.email || contact.linkedinUrl || '', phone: contact.phone, verified: contact.verificationStatus === 'verified' }))
  const reportLinkedInUrls = savedResult?.contacts.map(contact => normalizeExternalUrl(extractLinkedInUrl(contact.linkedinUrl || '') || '')) ?? []
  const visibleContacts = (reportContacts ?? refreshedContacts ?? profile?.contacts ?? []).slice(0, 3)
  // 我方保留：能不能进多渠道触达取决于有没有一个真能送达的邮箱（CX303）。
  // 这里读的是合并后的 visibleContacts，所以报告里带来的联系人同样会被检查。
  const primaryEmail = visibleContacts.find((contact) => contact.channel === 'email')
  const emailEligibility = evaluateCampaignEmailEligibility({
    email: primaryEmail?.value,
    verified: primaryEmail?.verified,
  })
  const hiddenContactCount = Math.max(0, (reportContacts?.length ?? (refreshedContacts ? totalContacts : profile?.contacts.length ?? 0)) - visibleContacts.length)
  const resolvedTradeSlug = tradeDetail?.detail?.slug || tradeSlug
  const tradeTrendMeta = tradeDetail?.trend ? TREND_META.get(tradeDetail.trend) : undefined
  const resolverCompanyName = customer?.company
  const resolverCountry = customer?.countryIso || customer?.country
  // Newly-enriched links override the profile's; DB socials (authoritative) sit in between.
  const mergedSocials = { ...profile?.socials, ...(dbSocials ?? {}), ...(enrichedSocials ?? {}) } as CompanySocialLinksDto
  const socialDomain = websiteUrl ? new URL(websiteUrl).hostname.replace(/^www\./, '') : ''

  // Reset per-open enrichment state when switching companies.
  useEffect(() => {
    setEnrichedSocials(null)
    setSocialEnrichmentStatus('never_checked')
    setSocialCheckedAt(undefined)
    setSocialRetryAt(undefined)
    setRefreshedContacts(null)
    setTotalContacts(0)
    setContactsReadState('idle')
  }, [customer?.id])

  useEffect(() => {
    if (!open || !profile?.leadId || !loadContacts) return
    let cancelled = false
    setContactsReadState('loading')
    void loadContacts(profile.leadId).then((result) => {
      if (cancelled) return
      setRefreshedContacts(result.contacts.map((contact) => ({
        name: contact.fullName,
        title: contact.title || '',
        channel: contact.email ? 'email' : 'linkedin',
        value: contact.email || contact.linkedinUrl || '',
        verified: contact.verificationStatus === 'verified',
      })))
      setTotalContacts(result.totalContacts)
      setContactsReadState('idle')
    }).catch(() => {
      if (!cancelled) setContactsReadState('error')
    })
    return () => { cancelled = true }
  }, [open, profile?.leadId, loadContacts])

  const retryLoadContacts = () => {
    if (!profile?.leadId || !loadContacts || contactsReadState === 'loading') return
    setContactsReadState('loading')
    void loadContacts(profile.leadId).then((result) => {
      setRefreshedContacts(result.contacts.map((contact) => ({
        name: contact.fullName,
        title: contact.title || '',
        channel: contact.email ? 'email' : 'linkedin',
        value: contact.email || contact.linkedinUrl || '',
        verified: contact.verificationStatus === 'verified',
      })))
      setTotalContacts(result.totalContacts)
      setContactsReadState('idle')
    }).catch(() => setContactsReadState('error'))
  }

  const refreshContacts = async (force = false) => {
    if (!profile?.leadId || !onRefreshContacts || refreshingContacts) return
    setRefreshingContacts(true)
    try {
      const result = force
        ? await onRefreshContacts(profile.leadId, { force: true })
        : await onRefreshContacts(profile.leadId)
      setRefreshedContacts(result.contacts.map((contact) => ({
        name: contact.fullName,
        title: contact.title || '',
        channel: contact.email ? 'email' : 'linkedin',
        value: contact.email || contact.linkedinUrl || '',
        verified: contact.verificationStatus === 'verified',
      })))
      setTotalContacts(result.totalContacts)
      if (reportMode) await buyerReport.reload()
      if (result.skipped) toast.info(tRef.current('search.recentContactsNoQuota'))
      else if (result.contacts.length > 0) toast.success(tRef.current('search.contactsUpdated'))
      else toast.info(tRef.current('search.noUsableContacts'))
    } catch (error) {
      toast.error(tRef.current('search.contactRefreshFailed'), { description: localizedDrawerError(error, tRef.current, 'search.tryAgainLater') })
    } finally {
      setRefreshingContacts(false)
    }
  }

  // Social icons come from the database first: read this company's stored social links by domain
  // whenever the drawer opens. If nothing is stored, auto-enrich once from Outscraper (1 credit)
  // and persist the result, so the icons light up without a manual step.
  useEffect(() => {
    setDbSocials(null)
    setSocialEnrichmentStatus('never_checked')
    setSocialCheckedAt(undefined)
    setSocialRetryAt(undefined)
    if (!open || !socialDomain) return
    let cancelled = false
    fetch(`/api/v1/companies/social-links?domain=${encodeURIComponent(socialDomain)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return
        const stored = d?.socialLinks as CompanySocialLinksDto | undefined
        if (stored) setDbSocials(stored)
        const status = d?.status === 'found' || d?.status === 'no_match' ? d.status : 'never_checked'
        const checkedAt = typeof d?.checkedAt === 'string' ? d.checkedAt : undefined
        const retryAt = typeof d?.retryAt === 'string' ? d.retryAt : undefined
        setSocialEnrichmentStatus(status)
        setSocialCheckedAt(checkedAt)
        setSocialRetryAt(retryAt)
        const retryNotDue = retryAt !== undefined && Date.parse(retryAt) > Date.now()
        // Only spend an Outscraper credit when neither the DB nor the profile already has links,
        // and the persisted retry window has elapsed. The server repeats this gate authoritatively.
        if (reportMode || !onEnrichSocials || hasSocialLink(stored) || hasSocialLink(profile?.socials) || retryNotDue) return
        setSocialRefreshing(true)
        onEnrichSocials({ domain: socialDomain, name: customer?.company })
          .then((socials) => {
            if (cancelled) return
            const found = hasSocialLink(socials)
            setSocialEnrichmentStatus(found ? 'found' : 'no_match')
            setEnrichedSocials(found ? socials : null)
          })
          .catch(() => undefined)
          .finally(() => { if (!cancelled) setSocialRefreshing(false) })
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [open, socialDomain, customer?.id, customer?.company, profile?.socials, onEnrichSocials, reportMode])

  const retrySocials = async () => {
    if (!onEnrichSocials || !socialDomain || socialRefreshing) return
    setSocialRefreshing(true)
    try {
      const socials = await onEnrichSocials({ domain: socialDomain, name: customer?.company, force: true })
      const found = hasSocialLink(socials)
      setDbSocials(found ? socials : {})
      setEnrichedSocials(found ? socials : null)
      setSocialEnrichmentStatus(found ? 'found' : 'no_match')
      setSocialCheckedAt(new Date().toISOString())
      setSocialRetryAt(undefined)
      toast.info(found ? tRef.current('search.socialDataUpdated') : tRef.current('search.socialRecheckedNoMatch'), { description: tRef.current('search.socialCheckCreditUsed') })
    } catch (error) {
      toast.error(tRef.current('search.socialCheckFailed'), { description: localizedDrawerError(error, tRef.current, 'search.tryAgainLater') })
    } finally {
      setSocialRefreshing(false)
    }
  }

  // Lazy: resolve and load deep customs detail only when a buyer card is opened.
  useEffect(() => {
    if (reportMode) {
      const detail = buyerReport.data?.tradeDetail
      setTradeDetail(detail ? { detail } : null)
      setTradeDetailState(detail ? 'done' : 'idle')
      return
    }
    const request = tradeSlug && loadTradeDetail
      ? () => loadTradeDetail(tradeSlug)
      : resolverCompanyName && resolveTradeSlug && loadTradeDetail
        ? async () => {
            const slug = await resolveTradeSlug({
              name: resolverCompanyName,
              ...(firstUsableValue(profile?.website) ? { website: firstUsableValue(profile?.website) } : {}),
              ...(resolverCountry ? { country: resolverCountry } : {}),
            })
            return slug ? loadTradeDetail(slug) : null
          }
        : null
    if (!open) {
      setTradeDetail(null)
      setTradeDetailState('idle')
      return
    }
    if (tradeSnapshot && tradeSlug) {
      setTradeDetail({
        slug: tradeSlug,
        capturedAt: tradeSnapshot.capturedAt,
        totalShipments: tradeSnapshot.shipments,
      })
      setTradeDetailState('done')
    } else {
      setTradeDetail(null)
      setTradeDetailState('idle')
    }

    if (!request) return
    let cancelled = false
    setTradeDetailState('loading')
    request()
      .then((detail) => {
        if (cancelled) return
        if (detail) {
          setTradeDetail(toTradeDetailEnvelope(detail))
          setTradeDetailState('done')
        } else if (tradeSnapshot && tradeSlug) {
          setTradeDetail({
            slug: tradeSlug,
            capturedAt: tradeSnapshot.capturedAt,
            totalShipments: tradeSnapshot.shipments,
          })
          setTradeDetailState('done')
        } else {
          setTradeDetail(null)
          setTradeDetailState('error')
        }
      })
      .catch(() => {
        if (!cancelled) setTradeDetailState(tradeSnapshot ? 'done' : 'error')
      })
    return () => { cancelled = true }
  }, [open, tradeSlug, loadTradeDetail, resolveTradeSlug, resolverCompanyName, resolverCountry, profile?.website, reportMode, buyerReport.data?.tradeDetail, tradeSnapshot])

  const handleRefreshTradeDetail = async () => {
    if (!resolvedTradeSlug || refreshIdempotencyKeyRef.current) return
    const idempotencyKey = `importyeti-refresh-${crypto.randomUUID()}`
    refreshIdempotencyKeyRef.current = idempotencyKey
    setRefreshingTradeDetail(true)
    setRefreshConfirmationOpen(false)
    try {
      const detail = refreshTradeDetail
        ? await refreshTradeDetail(resolvedTradeSlug, idempotencyKey)
        : loadTradeDetail
          ? await loadTradeDetail(resolvedTradeSlug, { force: true })
          : null
      setTradeDetail(detail ? toTradeDetailEnvelope(detail) : null)
      setTradeDetailState(detail ? 'done' : 'error')
      if (reportMode) await buyerReport.reload()
      if (detail) toast.success(tRef.current('search.customsDataRefreshed'))
      else toast.error(tRef.current('search.customsDataRefreshFailed'))
    } catch {
      setTradeDetailState('error')
      toast.error(tRef.current('search.customsDataRefreshFailed'))
    } finally {
      refreshIdempotencyKeyRef.current = null
      setRefreshingTradeDetail(false)
    }
  }

  useEffect(() => {
    if (!linkedinContactUrl) {
      setPendingOutreach([])
      return
    }
    let cancelled = false
    const target = linkedinContactUrl.replace(/\/+$/, '')
    listLinkedInOutreach()
      .then((result) => {
        if (cancelled || !result.ok) return
        setPendingOutreach(result.items.filter(
          (item) => item.status === 'pending-approval' && item.profileRef.replace(/\/+$/, '') === target,
        ))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [linkedinContactUrl, submittedApprovals])

  const copyText = (getLabel: () => string, value: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(value)
        .then(() => toast.success(tRef.current('search.copiedLabel', { label: getLabel() })))
        .catch(() => toast.info(tRef.current('search.manualCopyLabel', { label: getLabel() }), { description: value.slice(0, 120) }))
      return
    }
    toast.info(getLabel(), { description: value.slice(0, 120) })
  }

  const handleEnrichContact = async (ct: ContactInfo) => {
    const linkedinUrl = extractLinkedInUrl(ct.value)
    if (!linkedinUrl) return
    setEnrichingContact(ct.name)
    try {
      const result = await enrichLinkedInContact({ linkedinUrl })
      if (result.ok) {
        const enriched = result.profile as { fullName?: string; title?: string }
        toast.success(tRef.current('search.contactEnriched', { name: enriched.fullName ?? ct.name, title: enriched.title ?? '' }))
      } else {
        toast.error(localErrorMessage(result.error, tRef.current))
      }
    } finally {
      setEnrichingContact(null)
    }
  }

  const handleAccountSearch = async (ct: ContactInfo) => {
    if (!customer) return
    setSearchingContact(ct.name)
    try {
      const result = await searchLinkedInPeople({ keywords: `${ct.name} ${customer.company}`, limit: 5 })
      if (result.ok) {
        setPeopleResults((prev) => ({ ...prev, [ct.name]: result.results }))
        if (result.results.length === 0) toast.info(tRef.current('search.noMatchingPeople'))
      } else {
        toast.error(localErrorMessage(result.error, tRef.current))
      }
    } finally {
      setSearchingContact(null)
    }
  }

  const handleSavePerson = async (person: { publicId: string; fullName: string; headline: string; profileUrl: string }) => {
    if (!customer) return
    setSavingPerson(person.publicId)
    try {
      const result = await saveLinkedInPerson({ ...person, companyName: customer.company })
      if (result.ok) {
        toast.success(tRef.current('search.savedToLeadPool'))
      } else {
        toast.error(localErrorMessage(result.error, tRef.current))
      }
    } finally {
      setSavingPerson(null)
    }
  }

  const handleSubmitApproval = async () => {
    if (!customer || !linkedinContact || !linkedinContactUrl) return
    setSubmittingApproval(true)
    try {
      const result = await createLinkedInOutreach({
        contactName: linkedinContact.name,
        profileRef: linkedinContactUrl,
        kind: 'invite',
        text: dossier?.outreachDrafts?.linkedin ?? '',
      })
      if (result.ok) {
        toast.success(tRef.current('search.approvalSubmitted'), { description: tRef.current('search.approvalSubmittedDescription') })
        setSubmittedApprovals((prev) => ({ ...prev, [customer.id]: true }))
      } else {
        toast.error(localErrorMessage(result.error, tRef.current))
      }
    } finally {
      setSubmittingApproval(false)
    }
  }

  const handleApproveOutreach = async (item: LinkedInOutreachItemDto) => {
    setOutreachActionId(item.id)
    try {
      const result = await approveLinkedInOutreach(item.id)
      if (result.ok) {
        toast.success(tRef.current('search.approvedAndSent'))
        setPendingOutreach((prev) => prev.filter((entry) => entry.id !== item.id))
      } else {
        toast.error(localErrorMessage(result.error, tRef.current))
      }
    } finally {
      setOutreachActionId(null)
    }
  }

  const handleRejectOutreach = async (item: LinkedInOutreachItemDto) => {
    setOutreachActionId(item.id)
    try {
      const result = await rejectLinkedInOutreach(item.id)
      if (result.ok) {
        toast.success(tRef.current('search.approvalRejected'))
        setPendingOutreach((prev) => prev.filter((entry) => entry.id !== item.id))
      } else {
        toast.error(localErrorMessage(result.error, tRef.current))
      }
    } finally {
      setOutreachActionId(null)
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-hidden bg-sand-50 p-0 sm:max-w-[720px]">
        {customer && profile && (
          <div className="flex-1 overflow-y-auto p-5" data-lenis-prevent>
            <SheetHeader className="mb-4 p-0">
              <SheetTitle className="flex items-center gap-2 text-h2 text-sand-900">
                {customer.company}
                <span className="rounded-full bg-sand-100 px-2 py-0.5 text-caption font-normal text-sand-600">
                  {customer.countryIso} · {presentation?.countryLabel ?? (locale === 'en' && /^[A-Z]{2}$/.test(customer.countryIso)
                    ? new Intl.DisplayNames(['en'], { type: 'region' }).of(customer.countryIso) || customer.country
                    : customer.country)}
                </span>
              </SheetTitle>
              <div className="flex items-center gap-2">
                <VerificationBadge verification={reportMode ? [verificationFor('phone'), verificationFor('email'), verificationFor('reverseEvidence')] : customer.verification} />
                <span className="text-caption text-sand-400">·</span>
                <span className="text-caption text-sand-500">{t('search.stageValue', { stage: DRAWER_STAGE_KEYS[customer.stage] ? t(DRAWER_STAGE_KEYS[customer.stage]) : customer.stage })}</span>
              </div>
            </SheetHeader>

            {/* 1. 关键联系人 */}
            <motion.div custom={0} variants={sectionVariants} initial="hidden" animate="show" className="mt-4">
              <SectionCard
                title={t('search.keyContacts')}
                actions={profile.leadId && onRefreshContacts && (visibleContacts.length > 0 || contactsReadState === 'error') ? (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={refreshingContacts} onClick={() => void refreshContacts()}>
                      <RefreshCw size={13} className={refreshingContacts ? 'animate-spin' : undefined} />
                      {refreshingContacts ? t('search.fetching') : t('search.fetchContactsWithQuota')}
                    </Button>
                    {visibleContacts.length > 0 && (
                      <Button type="button" size="sm" variant="ghost" disabled={refreshingContacts} onClick={() => void refreshContacts(true)}>
                        {t('search.forceRefreshWithQuota')}
                      </Button>
                    )}
                  </div>
                ) : undefined}
                contentClassName="p-4"
              >
                {contactsReadState === 'loading' ? (
                  <div className="rounded-lg border border-dashed border-sand-300 bg-sand-50 px-4 py-6 text-center">
                    <p className="text-body-sm text-sand-700">{t('search.readingContactData')}</p>
                  </div>
                ) : contactsReadState === 'error' ? (
                  <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-4 py-6 text-center">
                    <p className="text-body-sm text-amber-800">{t('search.contactReadFailedStatusUnknown')}</p>
                    <Button type="button" size="sm" variant="outline" className="mt-3" onClick={retryLoadContacts}>
                      <RefreshCw size={13} />
                      {t('search.retryReadNoQuota')}
                    </Button>
                  </div>
                ) : visibleContacts.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-sand-300 bg-sand-50 px-4 py-6 text-center">
                    <p className="text-body-sm text-sand-700">{t('search.contactsNotFetched')}</p>
                    {profile.leadId && onRefreshContacts && (
                      <Button type="button" size="sm" className="mt-3 bg-pine-800 text-white hover:bg-pine-700" disabled={refreshingContacts} onClick={() => void refreshContacts()}>
                        <RefreshCw size={13} className={refreshingContacts ? 'animate-spin' : undefined} />
                        {refreshingContacts ? t('search.fetching') : t('search.fetchContactsWithQuota')}
                      </Button>
                    )}
                  </div>
                ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {visibleContacts.map((ct, index) => (
                    <div key={ct.name} className="rounded-lg border border-sand-200 p-3">
                      <p className="text-body-sm font-semibold text-sand-900">{ct.name}</p>
                      <p className="mt-0.5 text-caption text-sand-500">
                        {refreshedContacts === null && index === 0 && presentation?.primaryContactTitle
                          ? presentation.primaryContactTitle
                          : ct.title || t('search.procurementOwnerFallback')}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {ct.channel === 'email' ? (
                          <>
                            <Mail size={12} className="shrink-0 text-sand-400" />
                            {editingEmail === ct.value ? (
                              <form
                                className="flex flex-wrap items-center gap-1.5"
                                onSubmit={async (event) => {
                                  event.preventDefault()
                                  if (!onUpdateContactEmail || !customer) return
                                  const next = emailDraft.trim().toLowerCase()
                                  if (!next || next === ct.value) { setEditingEmail(null); return }
                                  setSavingEmail(true)
                                  const saved = await onUpdateContactEmail(customer.id, next)
                                  setSavingEmail(false)
                                  if (!saved) return
                                  // 改了地址就等于没验过，本地视图也要跟着退回未验证。
                                  setRefreshedContacts((prev) =>
                                    (prev ?? profile?.contacts ?? []).map((entry) =>
                                      entry.value === ct.value ? { ...entry, value: next, verified: false } : entry,
                                    ),
                                  )
                                  setEditingEmail(null)
                                }}
                              >
                                <input
                                  autoFocus
                                  type="email"
                                  value={emailDraft}
                                  onChange={(event) => setEmailDraft(event.target.value)}
                                  aria-label={t('leads.editContactEmail')}
                                  className="w-56 rounded-md border border-sand-300 px-2 py-1 font-mono text-[11px] text-sand-800 focus:border-pine-600 focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={savingEmail}
                                  className="cursor-pointer rounded-md border border-pine-600 px-2 py-1 text-[10px] text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {savingEmail ? t('leads.saving') : t('leads.saveContactEmail')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingEmail(null)}
                                  className="cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-[10px] text-sand-600"
                                >
                                  {t('leads.cancel')}
                                </button>
                              </form>
                            ) : (
                              <>
                            <span className="font-mono text-[11px] text-sand-700">{ct.value}</span>
                            {onUpdateContactEmail && (
                              <button
                                type="button"
                                onClick={() => { setEmailDraft(ct.value); setEditingEmail(ct.value) }}
                                aria-label={t('leads.editContactEmail')}
                                className="cursor-pointer rounded p-0.5 text-sand-400 transition-colors duration-fast hover:text-pine-700"
                              >
                                <Pencil size={11} />
                              </button>
                            )}
                            {ct.verified ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-success-bg px-1.5 py-px text-[10px] text-success">
                                <MailCheck size={9} /> {t('search.verified')}
                              </span>
                            ) : (
                              <span className="rounded-full bg-sand-100 px-1.5 py-px text-[10px] text-sand-500">{t('search.unverified')}</span>
                            )}
                              </>
                            )}
                          </>
                        ) : (() => {
                          const linkedinUrl = normalizeExternalUrl(extractLinkedInUrl(ct.value) ?? '')
                            ?? linkedinSearchUrl({ name: ct.name, company: customer.company })
                          return (
                          <a
                            href={linkedinUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={t('search.openLinkedInProfileAria', { name: ct.name })}
                            className="inline-flex items-center gap-1 rounded-full bg-[#2B6C9C]/10 px-2 py-0.5 text-[11px] text-[#2B6C9C] transition-colors duration-fast hover:bg-[#2B6C9C]/15 hover:text-[#174D73]"
                          >
                            <Linkedin size={10} />
                            <span className="max-w-[220px] truncate">{extractLinkedInUrl(ct.value) ? t('search.openProfile') : t('search.searchLinkedIn')}</span>
                            <ExternalLink size={10} />
                          </a>
                          )
                        })()}
                      </div>
                      {reportMode && (ct.phone || (ct.channel === 'email' && reportLinkedInUrls[index])) && <div className="mt-2 flex flex-wrap items-center gap-2 text-caption">
                        {ct.phone && <span className="font-mono text-sand-700">{ct.phone}</span>}
                        {ct.channel === 'email' && reportLinkedInUrls[index] && <a href={reportLinkedInUrls[index]!} target="_blank" rel="noreferrer" aria-label={t('search.openLinkedInProfileAria', { name: ct.name })} className="inline-flex items-center gap-1 text-[#2B6C9C] hover:underline">
                          <Linkedin size={12} /> {t('search.openProfile')} <ExternalLink size={10} />
                        </a>}
                      </div>}
                      {ct.channel === 'email' && !ct.verified && (
                        <button
                          type="button"
                          onClick={() =>
                            toast.info(tRef.current('search.verificationTaskDispatched'), { description: tRef.current('search.verifyingReachability', { value: ct.value }) })
                          }
                          className="mt-2 cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700"
                        >
                          {t('search.verifyContactPoint')}
                        </button>
                      )}
                      {ct.channel === 'linkedin' && (
                        extractLinkedInUrl(ct.value) ? (
                          <button
                            type="button"
                            disabled={enrichingContact === ct.name}
                            onClick={() => handleEnrichContact(ct)}
                            className="mt-2 cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {enrichingContact === ct.name ? t('search.enriching') : t('search.enrichProfile')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={searchingContact === ct.name}
                            onClick={() => handleAccountSearch(ct)}
                            className="mt-2 cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {searchingContact === ct.name ? t('search.searching') : t('search.searchWithAccount')}
                          </button>
                        )
                      )}
                      {ct.channel === 'linkedin' && !extractLinkedInUrl(ct.value) && peopleResults[ct.name] && peopleResults[ct.name].length > 0 && (
                        <ul className="mt-2 space-y-1.5 rounded-md border border-sand-200 bg-sand-50 p-2">
                          {peopleResults[ct.name].map((person) => (
                            <li key={person.publicId} className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-caption font-medium text-sand-800">{person.fullName}</p>
                                <p className="truncate text-[11px] text-sand-500">{person.headline}</p>
                              </div>
                              <button
                                type="button"
                                disabled={savingPerson === person.publicId}
                                onClick={() => handleSavePerson(person)}
                                className="shrink-0 cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {savingPerson === person.publicId ? t('search.saving') : t('search.saveLead')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
                )}
                {hiddenContactCount > 0 && <p className="mt-3 text-caption text-sand-500">{t(
                  hiddenContactCount === 1 ? 'search.hiddenContactCountOne' : 'search.hiddenContactCount',
                  { count: hiddenContactCount },
                )}</p>}
              </SectionCard>
            </motion.div>

            {/* 2. 公司画像 */}
            <motion.div custom={1} variants={sectionVariants} initial="hidden" animate="show">
              <SectionCard title={t('search.companyProfile')} contentClassName="p-4">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-sand-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Globe size={13} className="text-sand-400" />
                    {websiteUrl ? (
                      <a
                        href={websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={t('search.visitCompanyWebsiteAria', { company: customer.company })}
                        className="inline-flex items-center gap-1 rounded bg-pine-50 px-1.5 py-0.5 font-mono text-[11px] text-pine-700 transition-colors duration-fast hover:bg-pine-100 hover:text-pine-800"
                      >
                        {displayWebsite}
                        <ExternalLink size={10} />
                      </a>
                    ) : (
                      <span className="rounded bg-pine-50 px-1.5 py-0.5 font-mono text-[11px] text-pine-700">{displayWebsite ?? profilePresentation?.website ?? profile.website}</span>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 size={13} className="text-sand-400" />
                    {displayAddress ?? profilePresentation?.city ?? profile.city}
                  </span>
                  {displayPhone && (
                    <span className="inline-flex items-center gap-1.5">
                      <Phone size={13} className="text-sand-400" />
                      <span className="font-mono text-sand-800">{displayPhone}</span>
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5">
                    <Users size={13} className="text-sand-400" />
                    {t('search.employees')} <span className="font-mono text-sand-800">{profilePresentation?.employees ?? profile.employees}</span>
                  </span>
                  <span>
                    {t('search.annualRevenue')} <span className="font-mono text-sand-800">{profilePresentation?.revenue ?? profile.revenue}</span>
                  </span>
                </div>
                {/* 第二行：社媒图标 — 数据库有则高亮可点，无则暗置不可点 */}
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {SOCIAL_CHANNELS.map(({ key, label, Icon }) => {
                    const link = mergedSocials[key as keyof CompanySocialLinksDto]
                    const href = link ? normalizeExternalUrl(link) : null
                    return href ? (
                      <a
                        key={key}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        title={label}
                        aria-label={`${customer.company} · ${label}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-pine-50 text-pine-700 transition-colors duration-fast hover:bg-pine-100 hover:text-pine-800"
                      >
                        <Icon size={14} />
                      </a>
                    ) : (
                      <span
                        key={key}
                        title={t('search.socialNotInDatabase', { label })}
                        aria-disabled="true"
                        className="inline-flex h-7 w-7 cursor-not-allowed items-center justify-center rounded-full bg-sand-50 text-sand-300"
                      >
                        <Icon size={14} />
                      </span>
                    )
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-caption text-sand-500">
                  <span>
                    {socialEnrichmentStatus === 'never_checked' && t('search.socialNotChecked')}
                    {socialEnrichmentStatus === 'found' && t('search.socialLinksFound')}
                    {socialEnrichmentStatus === 'no_match' && t('search.socialCheckedNoMatch')}
                    {socialCheckedAt && t('search.socialCheckedAt', { date: formatCapturedDate(socialCheckedAt, t) })}
                    {socialEnrichmentStatus === 'no_match' && socialRetryAt && Date.parse(socialRetryAt) > Date.now() && t('search.retryAfterExpiry')}
                  </span>
                  {onEnrichSocials && socialDomain && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={socialRefreshing}
                      onClick={() => void retrySocials()}
                      title={t('search.recheckCostsOneCompanyCredit')}
                    >
                      <RefreshCw size={12} className={socialRefreshing ? 'animate-spin' : undefined} />
                      {socialRefreshing ? t('search.checking') : t('search.recheckCostsOneCredit')}
                    </Button>
                  )}
                </div>
                <p className="mt-2.5 text-body text-sand-700">{reportMode
                  ? buyerReport.data?.report?.analysis?.summary[locale] || savedResult?.company.description || t(buyerReport.generating ? 'buyer-report.profilePreparing' : 'buyer-report.profilePending')
                  : profilePresentation?.intro ?? profile.intro}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {(!reportMode ? profile.tags : []).map((tag, index) => (
                    <span key={tag} className="rounded-full bg-sand-100 px-2 py-0.5 text-caption text-sand-600">{profilePresentation?.tags[index] ?? tag}</span>
                  ))}
                </div>
              </SectionCard>
            </motion.div>

            {/* 2b. ImportYeti 完整企业档案：打开仅读取缓存；付费刷新必须显式确认。 */}
            {tradeDetailState !== 'idle' && (
              <motion.div custom={2} variants={sectionVariants} initial="hidden" animate="show" className="mt-4">
                <SectionCard
                  title={t('search.supplyChainTiming')}
                  description={t('search.customsDataCacheDescription')}
                  actions={resolvedTradeSlug && (refreshTradeDetail || loadTradeDetail) ? (
                    refreshTradeDetail ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={refreshingTradeDetail}
                      onClick={() => setRefreshConfirmationOpen(true)}
                      className="cursor-pointer border-sand-300 text-sand-700 hover:bg-sand-100"
                    >
                      {refreshingTradeDetail ? t('search.refreshing') : t('search.refreshCustomsData')}
                    </Button>
                    ) : (
                    <button
                      type="button"
                      aria-label={t('search.forceRefreshCustomsAria')}
                      disabled={tradeDetailState === 'loading'}
                      onClick={() => void handleRefreshTradeDetail()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:text-sand-400"
                    >
                      <RefreshCw size={12} className={cn(tradeDetailState === 'loading' && 'animate-spin')} />
                      {t('search.forceRefreshOneCredit')}
                    </button>
                  )) : undefined}
                  contentClassName="p-4"
                >
                  {tradeDetailState === 'loading' && (
                    <p className="text-caption text-sand-500">{t('search.readingCachedCustomsDetails')}</p>
                  )}
                  {tradeDetailState === 'error' && (
                    <p className="text-caption text-sand-500">{t('search.noCustomsData')}</p>
                  )}
                  {tradeDetailState === 'done' && !tradeDetail?.detail && !hasTradeDetailData(tradeDetail as CompanyTradeDetailDto) && (
                    <p className="text-caption text-sand-500">{t('search.noCustomsData')}</p>
                  )}
                  {tradeDetailState === 'done' && !tradeDetail?.detail && hasTradeDetailData(tradeDetail as CompanyTradeDetailDto) && tradeDetail && (
                    <>
                      <p className="mb-3 text-caption text-sand-500">{t('search.dataUpdatedAt', { date: formatCapturedDate(tradeDetail.capturedAt, t) })}</p>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-lg border border-sand-200 bg-white p-3">
                          <div className="flex items-center gap-1.5 text-caption text-sand-500">
                            <CalendarClock size={13} className="text-pine-600" /> {t('search.latestImport')}
                          </div>
                          <p className="mt-1 font-display text-[18px] font-bold leading-none text-sand-900">
                            {formatShipmentDate(tradeDetail.lastShipmentDate, t)}
                          </p>
                          {tradeDetail.monthsSinceLastShipment !== undefined && (
                            <p className="mt-1 text-[11px] text-sand-500">{formatRecency(tradeDetail.monthsSinceLastShipment, t)}</p>
                          )}
                        </div>
                        <div className="rounded-lg border border-sand-200 bg-white p-3">
                          <div className="flex items-center gap-1.5 text-caption text-sand-500">
                            <Ship size={13} className="text-pine-600" /> {t('search.importTrend')}
                          </div>
                          {tradeTrendMeta ? (
                            <span className={cn('mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption', tradeTrendMeta.className)}>
                              {(() => { const TrendIcon = tradeTrendMeta.Icon; return <TrendIcon size={12} /> })()}
                              {t(tradeTrendMeta.labelKey)}
                            </span>
                          ) : tradeDetail.trend ? (
                            <p className="mt-1 text-body-sm text-sand-500">{tradeDetail.trend}</p>
                          ) : (
                            <p className="mt-1 text-body-sm text-sand-400">{t('search.insufficientData')}</p>
                          )}
                          {tradeDetail.monthlyTeuRecent !== undefined && (
                            <p className="mt-1 text-[11px] text-sand-500">{t('search.recent12MonthTeuAverage', { value: tradeDetail.monthlyTeuRecent })}</p>
                          )}
                        </div>
                        <div className="rounded-lg border border-sand-200 bg-white p-3">
                          <div className="flex items-center gap-1.5 text-caption text-sand-500">
                            <Building2 size={13} className="text-pine-600" /> {tradeDetail.totalShipments !== undefined ? t('search.totalImports') : t('search.importActivity')}
                          </div>
                          <p className="mt-1 font-display text-[18px] font-bold leading-none text-sand-900">
                            {tradeDetail.totalShipments !== undefined
                              ? t(tradeDetail.totalShipments === 1 ? 'search.shipmentCountOne' : 'search.shipmentCount', { count: tradeDetail.totalShipments })
                              : tradeDetail.activeYears !== undefined
                                ? t(tradeDetail.activeYears === 1 ? 'search.yearCountOne' : 'search.yearCount', { count: tradeDetail.activeYears })
                                : t('search.pendingConfirmation')}
                          </p>
                          {tradeDetail.chinaShipmentSharePct !== undefined && (
                            <p className="mt-1 text-[11px] text-sand-500">{t('search.chinaSourcingShareValue', { value: tradeDetail.chinaShipmentSharePct })}</p>
                          )}
                        </div>
                      </div>

                      {tradeDetail.suppliers && tradeDetail.suppliers.length > 0 && (
                        <div className="mt-3 rounded-lg border border-sand-200 bg-sand-50 p-3">
                          <div className="mb-2 flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                            <Truck size={14} className="text-pine-700" /> {t('search.currentSuppliersCompetitors')}
                            {tradeDetail.newSupplierSignal && (
                              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">{t('search.recentlyAddedSupplier')}</span>
                            )}
                          </div>
                          <ul className="space-y-1.5">
                            {tradeDetail.suppliers.map((s) => (
                              <li key={s.name} className="flex items-center justify-between gap-2 text-caption">
                                <div className="min-w-0">
                                  <span className="font-medium text-sand-800">{s.name}</span>
                                  {s.country && <span className="ml-1.5 text-sand-500">· {s.country}</span>}
                                  {s.isNew && <span className="ml-1.5 rounded bg-amber-100 px-1 text-[10px] text-amber-700">{t('search.newBadge')}</span>}
                                </div>
                                <span className="shrink-0 text-[11px] text-sand-500">
                                  {s.shipments12m ? t(
                                    s.shipments12m === 1 ? 'search.recent12MonthShipmentCountOne' : 'search.recent12MonthShipmentCount',
                                    { count: s.shipments12m },
                                  ) : ''}{s.businessLength ? ` · ${s.businessLength}` : ''}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                  {tradeDetailState === 'done' && tradeDetail?.detail && (
                    <>
                      {!tradeDetail.detail.salesBrief && (
                        <p className="mb-3 rounded-lg border border-dashed border-sand-300 bg-sand-50 px-3 py-2 text-caption text-sand-500">
                          {t('search.salesBriefUnavailable')}
                        </p>
                      )}
                      <ImportYetiCompanyProfile
                        detail={tradeDetail.detail}
                        cacheState={tradeDetail.cacheState}
                        fetchedAt={tradeDetail.fetchedAt}
                        requestCost={tradeDetail.requestCost}
                      />
                    </>
                  )}
                </SectionCard>
              </motion.div>
            )}

            {/* 3. 买家情报包 */}
            {reportMode && !hideSpeculativeSections && <div className="mt-4"><LeadBuyerReportPanel state={buyerReport} /></div>}
            {dossier && !reportMode && !hideSpeculativeSections && (
              <motion.div custom={3} variants={sectionVariants} initial="hidden" animate="show" className="mt-4">
                <SectionCard
                  title={t('search.buyerIntelligencePackage')}
                  description={`${dossierPresentation?.sourceBadge ?? dossier.sourceBadge} · ${dossierPresentation?.confidenceLabel ?? dossier.confidenceLabel} · ${dossierPresentation?.freshnessLabel ?? dossier.freshnessLabel}`}
                  actions={
                    <button
                      type="button"
                      onClick={() => copyText(() => tRef.current('search.fullIntelligencePackage'), dossier.exportMarkdown)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700"
                    >
                      <Clipboard size={12} />
                      {t('search.copy')}
                    </button>
                  }
                  contentClassName="p-4"
                >
                  <div className="grid gap-2 sm:grid-cols-4">
                    {dossier.tradeMetrics.map((metric, index) => (
                      <div key={metric.label} className="rounded-lg border border-sand-200 bg-white p-3">
                        <p className="text-caption text-sand-500">{dossierPresentation?.tradeMetrics[index]?.label ?? metric.label}</p>
                        <p className="mt-1 font-display text-[20px] font-bold leading-none text-sand-900">{dossierPresentation?.tradeMetrics[index]?.value ?? metric.value}</p>
                        <p className="mt-1 text-[11px] text-sand-500">{dossierPresentation?.tradeMetrics[index]?.note ?? metric.note}</p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 rounded-lg border border-sand-200 bg-sand-50 p-3">
                    <div className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900">
                      <Database size={14} className="text-pine-700" />
                      {t('search.buyerSignalEvidence')}
                    </div>
                    <ul className="space-y-1.5">
                      {dossier.evidence.map((item, index) => (
                        <li key={item} className="text-caption text-sand-700">{dossierEvidencePresentation?.[index] ?? item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    <div className="rounded-lg border border-sand-200 p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                          <Users size={14} className="text-pine-700" />
                          {t('search.contactFilters')}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(() => tRef.current('search.contactFilterCriteria'), dossier.apolloFilters.titles.join(', '))}
                          className="text-caption text-sand-500 hover:text-pine-700"
                        >
                          {t('search.copyTitles')}
                        </button>
                      </div>
                      <p className="text-caption text-sand-500">{t('search.jobTitles')}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {dossier.apolloFilters.titles.map((title) => (
                          <span key={title} className="rounded-full bg-pine-50 px-2 py-0.5 text-[11px] text-pine-700">{title}</span>
                        ))}
                      </div>
                      <p className="mt-2 text-caption text-sand-500">{t('search.departmentSeniority')}</p>
                      <p className="mt-1 text-caption text-sand-700">
                        {dossier.apolloFilters.departments.join(', ')} · {dossier.apolloFilters.seniorities.join(', ')}
                      </p>
                    </div>

                    <div className="rounded-lg border border-sand-200 p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                          <Linkedin size={14} className="text-[#2B6C9C]" />
                          {t('search.providerLinkedInSearch')}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(() => tRef.current('search.linkedInSearchQuery'), dossier.linkedin.titleQuery)}
                          className="text-caption text-sand-500 hover:text-pine-700"
                        >
                          {t('search.copy')}
                        </button>
                      </div>
                      <p className="text-caption text-sand-500">{t('search.region')}</p>
                      <p className="mt-1 text-caption text-sand-700">{dossier.linkedin.geography}</p>
                      <p className="mt-2 text-caption text-sand-500">{t('search.jobTitleBoolean')}</p>
                      <p className="mt-1 rounded-md bg-sand-50 p-2 font-mono text-[11px] leading-relaxed text-sand-700">
                        {dossier.linkedin.titleQuery}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-sand-200 p-3">
                    <div className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-sand-900">
                      <Search size={14} className="text-amber-500" />
                      {t('search.publicWebVerificationQueries')}
                    </div>
                    <div className="grid gap-2">
                      {dossier.googleGroups.map((group) => {
                        const groupPresentation = dossierPresentation?.googleGroups.get(group.key)
                        const groupLabel = groupPresentation?.label ?? group.label
                        return (
                        <div key={group.key} className="rounded-md bg-white p-2">
                          <p className="mb-1 text-caption font-medium text-sand-700">{groupLabel}</p>
                          {group.queries.map((query, index) => (
                            <button
                              key={query.query}
                              type="button"
                              onClick={() => copyText(() => dossierPresentationRef.current?.googleGroups.get(group.key)?.label ?? group.label, query.query)}
                              className="block w-full cursor-pointer truncate rounded px-1.5 py-1 text-left font-mono text-[11px] text-sand-600 transition-colors duration-fast hover:bg-pine-50 hover:text-pine-700"
                              title={groupPresentation?.purposes[index] ?? query.purpose}
                            >
                              {query.query}
                            </button>
                          ))}
                        </div>
                        )
                      })}
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <div className="mb-1 flex items-center gap-2 text-body-sm font-semibold text-sand-900">
                      <FileSearch size={14} className="text-amber-600" />
                      {t('search.recommendedOpeningAngle')}
                    </div>
                    <p className="text-body-sm text-sand-700">{dossier.outreachAngle}</p>
                  </div>

                  {dossier.outreachDrafts && (
                    <div className="mt-3 grid gap-3 lg:grid-cols-3">
                      <div className="rounded-lg border border-sand-200 bg-white p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                            <Mail size={14} className="text-pine-700" />
                            {t('search.emailDraft')}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(() => tRef.current('search.emailDraft'), dossier.outreachDrafts?.email ?? '')}
                            className="text-caption text-sand-500 hover:text-pine-700"
                          >
                            {t('search.copy')}
                          </button>
                        </div>
                        <p className="line-clamp-5 whitespace-pre-line text-caption leading-relaxed text-sand-700">
                          {dossier.outreachDrafts.email || t('search.pendingGeneration')}
                        </p>
                      </div>
                      <div className="rounded-lg border border-sand-200 bg-white p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                            <Linkedin size={14} className="text-[#2B6C9C]" />
                            {t('search.linkedInDraft')}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyText(() => tRef.current('search.linkedInDraft'), dossier.outreachDrafts?.linkedin ?? '')}
                              className="text-caption text-sand-500 hover:text-pine-700"
                            >
                              {t('search.copy')}
                            </button>
                            <button
                              type="button"
                              disabled={!linkedinContactUrl || submittingApproval || Boolean(customer && submittedApprovals[customer.id])}
                              title={!linkedinContactUrl ? t('search.missingLinkedInLink') : undefined}
                              onClick={handleSubmitApproval}
                              className="cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {customer && submittedApprovals[customer.id]
                                ? t('search.approvalSubmittedShort')
                                : submittingApproval ? t('search.submitting') : t('search.submitForApproval')}
                            </button>
                          </div>
                        </div>
                        <p className="line-clamp-5 whitespace-pre-line text-caption leading-relaxed text-sand-700">
                          {dossier.outreachDrafts.linkedin || t('search.pendingGeneration')}
                        </p>
                        {pendingOutreach.length > 0 && (
                          <div className="mt-2 space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-2">
                            <p className="text-[11px] font-medium text-amber-700">{t('search.pendingApproval')}</p>
                            {pendingOutreach.map((item) => (
                              <div key={item.id} className="rounded-md bg-white p-2">
                                <p className="line-clamp-2 whitespace-pre-line text-caption text-sand-700">{item.text}</p>
                                <div className="mt-1.5 flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={outreachActionId !== null}
                                    onClick={() => handleApproveOutreach(item)}
                                    className="cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {outreachActionId === item.id ? t('search.processing') : t('search.approveAndSend')}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={outreachActionId !== null}
                                    onClick={() => handleRejectOutreach(item)}
                                    className="cursor-pointer rounded-md border border-sand-300 px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:border-pine-600 hover:text-pine-700 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {t('search.reject')}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="rounded-lg border border-sand-200 bg-white p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                            <Send size={14} className="text-amber-600" />
                            {t('search.whatsAppDraft')}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(() => tRef.current('search.whatsAppDraft'), dossier.outreachDrafts?.whatsapp ?? '')}
                            className="text-caption text-sand-500 hover:text-pine-700"
                          >
                            {t('search.copy')}
                          </button>
                        </div>
                        <p className="line-clamp-5 whitespace-pre-line text-caption leading-relaxed text-sand-700">
                          {dossier.outreachDrafts.whatsapp || t('search.pendingGeneration')}
                        </p>
                      </div>
                    </div>
                  )}
                </SectionCard>
              </motion.div>
            )}

            {/* 4. 信号时间线 */}
            {!reportMode && !hideSpeculativeSections && <motion.div custom={4} variants={sectionVariants} initial="hidden" animate="show" className="mt-4">
              <SectionCard title={t('search.signalTimeline')} description={t('search.lieyingSignalTracking')} contentClassName="p-4">
                <ul>
                  {profile.signals.map((s, i) => (
                    <motion.li
                      key={s.date + s.text}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.3 + 0.08 * i, duration: 0.3 }}
                      className="relative flex gap-3 pb-4 last:pb-0"
                    >
                      {i < profile.signals.length - 1 && (
                        <span className="absolute left-[7px] top-5 h-[calc(100%-16px)] border-l border-dashed border-sand-300" />
                      )}
                      <span
                        className={cn(
                          'relative mt-0.5 flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border-2',
                          i === 0 ? 'border-amber-500 bg-amber-100' : 'border-sand-300 bg-white',
                        )}
                      >
                        <span className={cn('h-[5px] w-[5px] rounded-full', i === 0 ? 'bg-amber-500' : 'bg-sand-300')} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-body-sm text-sand-800">{profilePresentation?.signalTexts?.[i] ?? s.text}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-sand-500">{profilePresentation?.signalDates[i] ?? s.date}</p>
                      </div>
                    </motion.li>
                  ))}
                </ul>
              </SectionCard>
            </motion.div>}

            {/* 5. AI 建议 */}
            {!reportMode && !hideSpeculativeSections && <motion.div custom={dossier ? 4 : 3} variants={sectionVariants} initial="hidden" animate="show" className="mt-4">
              <SectionCard title={t('search.aiRecommendations')} description={t('search.zhiyinValueMatchGenerated')} contentClassName="p-4">
                <div className="flex items-start gap-2.5">
                  <Lightbulb size={16} className="mt-0.5 shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <p className="text-body-sm text-sand-800">
                      {t('search.entryValuePoint')}<span className="font-semibold">{profilePresentation?.valuePoint ?? profile.valuePoint}</span>
                    </p>
                    <p className="mt-1 text-caption text-sand-600">
                      {t('search.recommendedChannel')}<span className="font-medium text-pine-700">{profilePresentation?.channelAdvice ?? profile.channelAdvice}</span>
                    </p>
                    {/*
                      这里原本挂着两条写死的证据（《精冲工艺产品手册.pdf》P.12 和
                      《2024 产能与交付白皮书.pdf》P.6），任何客户打开抽屉看到的都是这两条。
                      ResultProfile 上没有证据字段，接不上真实来源，所以不显示——
                      显示假的溯源比不显示溯源更糟。
                    */}
                  </div>
                </div>
              </SectionCard>
            </motion.div>}

            {/* 底部操作 */}
            {footer ? (
              <motion.div custom={dossier ? 5 : 4} variants={sectionVariants} initial="hidden" animate="show" className="mt-4">
                {footer(customer.id)}
              </motion.div>
            ) : (
            <>
            {!emailEligibility.eligible && (
              <p className="mt-4 text-caption text-amber-700" role="status">
                {t('cx-discovery.emailBlockedReason')}
              </p>
            )}
            <motion.div custom={dossier ? 5 : 4} variants={sectionVariants} initial="hidden" animate="show" className="mt-4 flex gap-2">
              <Button
                className="flex-1 cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
                disabled={busyAction !== null || Boolean(profile.leadId)}
                onClick={async () => {
                  setBusyAction('lead')
                  try {
                    await onAddLead?.(customer.id)
                    toast.success(tRef.current('search.addedAndVerificationStarted'), {
                      description: tRef.current('search.intelligencePreprocessed', { company: customer.company }),
                    })
                    onOpenChange(false)
                  } catch (error) {
                    toast.error(tRef.current('search.addToLeadPoolFailed'), {
                      description: localizedDrawerError(error, tRef.current, 'search.checkBackendAndRetry'),
                    })
                  } finally {
                    setBusyAction(null)
                  }
                }}
              >
                <ShieldCheck size={15} />
                {profile.leadId ? t('search.alreadyInMyLeads') : busyAction === 'lead' ? t('search.processing') : t('search.addToMyLeadsAndVerify')}
              </Button>
              <Button
                variant="outline"
                className="cursor-pointer border-sand-300 text-sand-700 hover:bg-sand-100"
                disabled={busyAction !== null}
                onClick={async () => {
                  if (!onCreateCampaignDraft || !emailEligibility.eligible) {
                    toast.info(t('cx-discovery.emailRequiredForCampaign'), {
                      description: t('cx-discovery.emailRequiredNextStep'),
                    })
                    return
                  }
                  setBusyAction('campaign')
                  try {
                    await onCreateCampaignDraft?.(customer.id)
                    toast.success(tRef.current('search.outreachDraftCreated'), { description: tRef.current('search.outreachDraftCreatedDescription') })
                    onOpenChange(false)
                    navigate('/campaigns')
                  } catch (error) {
                    toast.error(tRef.current('search.createCampaignDraftFailed'), {
                      description: localizedDrawerError(error, tRef.current, 'search.checkBackendAndRetry'),
                    })
                  } finally {
                    setBusyAction(null)
                  }
                }}
              >
                <Send size={15} />
                {busyAction === 'campaign' ? t('search.generating') : emailEligibility.eligible ? t('search.generateFirstOutreach') : t('cx-discovery.completeEmail')}
              </Button>
            </motion.div>
            </>
            )}
          </div>
        )}
      </SheetContent>
      </Sheet>

      <AlertDialog open={refreshConfirmationOpen} onOpenChange={setRefreshConfirmationOpen}>
        <AlertDialogContent className="rounded-xl sm:max-w-[460px]">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('search.refreshCustomsDataQuestion')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('search.refreshCustomsDataDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={refreshingTradeDetail}>{t('search.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={refreshingTradeDetail}
              onClick={() => void handleRefreshTradeDetail()}
              className="bg-pine-800 text-white hover:bg-pine-700"
            >
              {t('search.confirmRefreshOneCredit')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function localizedDrawerError(error: unknown, t: Translate, fallbackKey: TranslationKey): string {
  if (error && typeof error === 'object') {
    const descriptor = error as { searchErrorKind?: unknown; translationKey?: unknown }
    if (descriptor.searchErrorKind === LOCAL_SEARCH_ERROR_TAG && typeof descriptor.translationKey === 'string') {
      return t(descriptor.translationKey)
    }
  }
  const message = error instanceof Error ? error.message : ''
  return message || t(fallbackKey)
}

function firstUsableValue(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => value !== undefined && !isPlaceholderValue(value))?.trim()
}

function isPlaceholderValue(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  if (!normalized || normalized === '-' || normalized === '—') return true
  return /待(确认|补全|核验|公开网页核验)|未知|未收录|not available|unknown/u.test(normalized)
}
