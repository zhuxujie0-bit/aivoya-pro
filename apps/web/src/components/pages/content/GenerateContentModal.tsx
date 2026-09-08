/**
 * AI 生成内容 Modal（content.md 交互补充）：选产品 → 选渠道 → 选市场/角色 → 生成（真实任务轮询 → 结果卡）。
 */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { CHANNEL_MAP } from '@/data/mock'
import { ChannelIcon } from '@/components/shared'
import { createMediaJob, getMediaJob, type MediaAssetDto, type MediaJobType } from '@/lib/media/client'
import { roleLabelsFor, CONTENT_GEN_ROLE_KEYS } from '@/lib/audience/buyer-roles'
import { listProducts, type ProductView } from '@/lib/products/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'
import { MARKET_LANGUAGE } from './mapMediaAsset'
import { ContactInfoInput, rememberContactInfo } from './ContactInfoInput'

export type GenerateType = '营销文案' | '海报' | '产品图' | '视频脚本' | '数字人视频'

const TYPE_TO_API: Partial<Record<GenerateType, MediaJobType>> = {
  [originalText('海报')]: 'poster',
  [originalText('产品图')]: 'product_image',
  [originalText('营销文案')]: 'copy',
  [originalText('视频脚本')]: 'script',
}

/* 受众标签统一取自 @/lib/audience/buyer-roles；内容生成不含渠道商，理由见该文件注释。 */
const ROLES = roleLabelsFor(CONTENT_GEN_ROLE_KEYS)

// 市场 → 输出语言（只读展示，与后端 aivo-media-api.ts 的 MARKET_LANGUAGE 保持一致）。
// 仅用于让用户所见即所得；真正的语言强绑定在服务端根据 market 推导，前端不传语言。
const MARKET_LANGUAGE_LABEL_KEYS: Record<string, TranslationKey> = {
  [originalText('德国')]: 'content.languageGerman',
  [originalText('美国')]: 'content.languageEnglish',
  [originalText('墨西哥')]: 'content.languageSpanish',
  [originalText('波兰')]: 'content.languagePolish',
  [originalText('阿联酋')]: 'content.languageEnglish',
  [originalText('越南')]: 'content.languageVietnamese',
  [originalText('巴西')]: 'content.languagePortugueseBrazil',
}

const POLL_INTERVAL_MS = 2000
/** 约 60 秒（图片生成较慢）：30 次 × 2 秒 */
const POLL_MAX_ATTEMPTS = 30

interface GenerateContentModalProps {
  open: boolean
  type: GenerateType
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

type GenerationError =
  | { readonly kind: 'key'; readonly key: TranslationKey }
  | { readonly kind: 'original'; readonly message: string }

export function GenerateContentModal({ open, type, onOpenChange, onSaved }: GenerateContentModalProps) {
  const { t } = useLanguage()
  const [product, setProduct] = useState('')
  const [productOptions, setProductOptions] = useState<readonly ProductView[]>([])
  const [productsLoading, setProductsLoading] = useState(false)
  const [productsError, setProductsError] = useState(false)
  const [channel, setChannel] = useState('email')
  const [market, setMarket] = useState('')
  const [role, setRole] = useState<string>(originalText('采购负责人'))
  const [contactInfo, setContactInfo] = useState('')
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [result, setResult] = useState<MediaAssetDto | null>(null)
  const [generationError, setGenerationError] = useState<GenerationError | null>(null)
  const runRef = useRef(0)

  const apiType = TYPE_TO_API[type]

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return undefined
      setProductsLoading(true)
      setProductsError(false)
      return listProducts()
    }).then((page) => {
      if (!page) return
      if (cancelled) return
      setProductOptions(page.items)
      setProductsError(false)
      setProduct((current) => page.items.some(({ id }) => id === current) ? current : page.items[0]?.id ?? '')
    }).catch(() => {
      if (cancelled) return
      setProductOptions([])
      setProduct('')
      setProductsError(true)
    }).finally(() => {
      if (!cancelled) setProductsLoading(false)
    })
    return () => { cancelled = true }
  }, [open])

  const reset = () => {
    runRef.current += 1
    setPhase('idle')
    setResult(null)
    setGenerationError(null)
  }

  const fail = (error: GenerationError) => {
    setGenerationError(error)
    setPhase('error')
  }

  const poll = async (jobId: string, runId: number, attempt: number) => {
    const res = await getMediaJob(jobId)
    if (runId !== runRef.current) return
    if (!res.ok) return fail({ kind: 'original', message: res.error.message })
    if (res.status === 'done' && res.asset) {
      setResult(res.asset)
      setPhase('done')
      return
    }
    if (res.status === 'failed') return fail(res.error
      ? { kind: 'original', message: res.error }
      : { kind: 'key', key: 'content.generationFailedRetry' })
    if (attempt >= POLL_MAX_ATTEMPTS) return fail({ kind: 'key', key: 'content.generationTimedOut' })
    window.setTimeout(() => void poll(jobId, runId, attempt + 1), POLL_INTERVAL_MS)
  }

  const generate = async () => {
    if (!apiType) return
    const runId = ++runRef.current
    setPhase('loading')
    setResult(null)
    setGenerationError(null)
    const trimmedContactInfo = contactInfo.trim()
    const created = await createMediaJob({
      type: apiType,
      productId: product,
      channel,
      market,
      role,
      ...(trimmedContactInfo ? { contactInfo: trimmedContactInfo } : {}),
    })
    if (runId !== runRef.current) return
    if (!created.ok) return fail({ kind: 'original', message: created.error.message })
    if (trimmedContactInfo) rememberContactInfo(trimmedContactInfo)
    void poll(created.jobId, runId, 1)
  }

  const close = (o: boolean) => {
    if (!o) reset()
    onOpenChange(o)
  }

  const productName = productOptions.find((p) => p.id === product)?.name ?? ''
  const isImageResult = result?.type === 'poster' || result?.type === 'product_image'
  const resultParagraphs = result?.textContent?.split('\n').map((l) => l.trim()).filter(Boolean) ?? []
  const outputLanguageKey = Object.hasOwn(MARKET_LANGUAGE_LABEL_KEYS, market) ? MARKET_LANGUAGE_LABEL_KEYS[market] : undefined
  const imageCopyLanguage = MARKET_LANGUAGE[market]
  const visibleErrorMessage = generationError?.kind === 'key' ? t(generationError.key) : generationError?.message ?? ''

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles size={17} className="text-amber-500" />
            {t('content.aiGenerateContent', { type: generateTypeLabel(type, t) })}
          </DialogTitle>
          <DialogDescription>{t('content.generateDialogDescription')}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* 左：配置 */}
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="mb-1.5 text-caption text-sand-600">{t('content.selectProduct')}</p>
                <Select value={product} onValueChange={(v) => { setProduct(v); reset() }} disabled={productsLoading || productsError || productOptions.length === 0}>
                  <SelectTrigger className="w-full"><SelectValue placeholder={productsLoading ? t('content.loadingEllipsis') : t('content.pleaseSelectProduct')} /></SelectTrigger>
                  <SelectContent>
                    {productOptions.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {productsError && <p role="alert" className="mt-1 text-caption text-danger">{t('content.productProfilesLoadFailed')}</p>}
                {!productsLoading && !productsError && productOptions.length === 0 && <p className="mt-1 text-caption text-sand-500">{t('content.noProductProfiles')}</p>}
              </div>
              <div>
                <p className="mb-1.5 text-caption text-sand-600">{t('content.deliveryChannel')}</p>
                <Select value={channel} onValueChange={(v) => { setChannel(v); reset() }}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.values(CHANNEL_MAP).map((c) => (
                      <SelectItem key={c.key} value={c.key}>
                        <span className="flex items-center gap-2">
                          <ChannelIcon channel={c.key} size={13} />
                          {c.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="mb-1.5 text-caption text-sand-600">{t('content.targetMarket')}</p>
                <Input value={market} onChange={(event) => { setMarket(event.target.value); reset() }} placeholder={t('content.enterRealTargetMarket')} />
                <p className="mt-1 text-caption text-sand-500">{t('content.outputLanguage', {
                  language: market ? outputLanguageKey ? t(outputLanguageKey) : t('content.aiDecidesByMarket') : t('content.marketPending'),
                })}</p>
              </div>
              <div>
                <p className="mb-1.5 text-caption text-sand-600">{t('content.targetRole')}</p>
                <Select value={role} onValueChange={(v) => { setRole(v); reset() }}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r} value={r}>{roleLabel(r, t)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {(apiType === 'poster' || apiType === 'product_image') && (
              <div className="w-full">
                <p className="mb-1.5 text-caption text-sand-600">{t('content.contactInfo')}</p>
                <ContactInfoInput value={contactInfo} onChange={setContactInfo} />
                <p className="mt-1 text-caption leading-5 text-sand-500">
                  {t('content.imageCopyLanguage', { language: imageCopyLanguage ? languageLabel(imageCopyLanguage, t) : t('content.aiAutomaticallyDecidesByMarket') })}
                </p>
              </div>
            )}
            <Button
              onClick={() => void generate()}
              disabled={phase === 'loading' || !apiType || !product || !market.trim()}
              className="w-full cursor-pointer bg-pine-800 text-white hover:bg-pine-700"
            >
              {phase === 'loading' ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Sparkles size={14} className="mr-1.5" />}
              {phase === 'loading' ? t('content.writingAgentGenerating') : t('content.generate')}
            </Button>
            {!apiType && (
              <p className="text-caption leading-5 text-amber-600">{t('content.digitalHumanPhaseThree')}</p>
            )}
            <p className="text-caption leading-5 text-sand-500">
              {t('content.generatedContentReviewNotice')}
            </p>
          </div>

          {/* 右：结果卡 */}
          <div className="relative min-h-[260px] overflow-hidden rounded-md border border-sand-200 bg-sand-50/60">
            <AnimatePresence mode="wait">
              {phase === 'idle' && (
                <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                  <Sparkles size={28} className="text-sand-300" />
                  <p className="text-caption text-sand-500">{t('content.finishConfiguration')}<br />{t('content.resultPreviewHere')}</p>
                </motion.div>
              )}
              {phase === 'loading' && (
                <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3 p-5">
                  <div className="h-4 w-2/3 rounded bg-sand-100" />
                  <div className="h-3 w-full rounded bg-sand-100" />
                  <div className="h-3 w-11/12 rounded bg-sand-100" />
                  <div className="h-3 w-4/5 rounded bg-sand-100" />
                  <div className="h-16 w-full rounded bg-sand-100" />
                  <div className="pointer-events-none absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/70 to-transparent" />
                </motion.div>
              )}
              {phase === 'error' && (
                <motion.div key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                  <AlertCircle size={28} className="text-danger" />
                  <p className="text-caption leading-5 text-sand-700">{visibleErrorMessage}</p>
                  <Button size="sm" variant="outline" className="mt-1 cursor-pointer" onClick={() => void generate()}>
                    <RefreshCw size={13} className="mr-1.5" />
                    {t('content.retry')}
                  </Button>
                </motion.div>
              )}
              {phase === 'done' && (
                <motion.div key="done" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="flex h-full flex-col p-5">
                  <p className="text-body-sm font-semibold text-sand-900">
                    {market}·{roleLabel(role, t)}·{CHANNEL_MAP[channel as keyof typeof CHANNEL_MAP]?.label ?? channel} {generateTypeLabel(type, t)}
                  </p>
                  <p className="mt-0.5 text-caption text-sand-500">{t('content.valueSource', { productName })}</p>
                  {isImageResult && result?.fileUrl ? (
                    <div className="mt-3 rounded-md bg-white p-2 ring-1 ring-sand-200">
                      <img src={result.fileUrl} alt={result.title} className="w-full rounded-md object-cover" />
                    </div>
                  ) : (
                    <div className="mt-3 max-h-[220px] space-y-2 overflow-y-auto rounded-md bg-white p-3.5 text-caption leading-5 text-sand-700 ring-1 ring-sand-200">
                      {resultParagraphs.map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                      {t('content.newlyGeneratedPendingReview')}
                    </span>
                  </div>
                  <div className="mt-auto flex items-center gap-2 pt-4">
                    <Button size="sm" className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => { close(false); onSaved() }}>
                      <Save size={13} className="mr-1.5" />
                      {t('content.saveToContentAssets')}
                    </Button>
                    <Button size="sm" variant="outline" className="cursor-pointer" onClick={() => void generate()}>
                      <RefreshCw size={13} className="mr-1.5" />
                      {t('content.regenerate')}
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function generateTypeLabel(type: GenerateType, t: (key: TranslationKey) => string): string {
  const keys: Partial<Record<GenerateType, TranslationKey>> = {
    [originalText('营销文案')]: 'content.generateTypeMarketingCopy',
    [originalText('海报')]: 'content.assetTypePoster',
    [originalText('产品图')]: 'content.generateTypeProductImage',
    [originalText('视频脚本')]: 'content.generateTypeVideoScript',
    [originalText('数字人视频')]: 'content.generateTypeDigitalHumanVideo',
  }
  const key = Object.hasOwn(keys, type) ? keys[type] : undefined
  return key ? t(key) : type
}

function roleLabel(role: string, t: (key: TranslationKey) => string): string {
  const keys: Record<string, TranslationKey> = {
    [originalText('采购负责人')]: 'content.roleBuyer',
    [originalText('工程师')]: 'content.roleEngineer',
    [originalText('企业高管')]: 'content.roleExecutive',
  }
  const key = Object.hasOwn(keys, role) ? keys[role] : undefined
  return key ? t(key) : role
}

function languageLabel(language: string, t: (key: TranslationKey) => string): string {
  const keys: Record<string, TranslationKey> = {
    [originalText('中文')]: 'content.languageChinese',
    [originalText('英语')]: 'content.languageEnglish',
    [originalText('德语')]: 'content.languageGerman',
    [originalText('西班牙语')]: 'content.languageSpanish',
    [originalText('西语')]: 'content.languageSpanishShort',
    [originalText('波兰语')]: 'content.languagePolish',
    [originalText('阿语')]: 'content.languageArabicShort',
    [originalText('越南语')]: 'content.languageVietnamese',
    [originalText('葡语')]: 'content.languagePortugueseShort',
    [originalText('葡萄牙语（巴西）')]: 'content.languagePortugueseBrazil',
  }
  const key = Object.hasOwn(keys, language) ? keys[language] : undefined
  return key ? t(key) : language
}
