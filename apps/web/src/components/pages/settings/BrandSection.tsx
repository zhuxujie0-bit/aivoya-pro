import { useEffect, useState, useLayoutEffect, useRef } from 'react'
import { Loader2, Upload, X } from 'lucide-react'
import type { BrandProfileResponse } from '@aivoya/contracts'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { SettingsSection } from './Section'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

interface BrandForm {
  companyName: string
  nameEn: string
  site: string
  business: string
  address: string
  signature: string
  logoUrl: string
}

interface CompanyField { key: keyof BrandForm; labelKey: TranslationKey; mono?: boolean }

const COMPANY_FIELDS: readonly CompanyField[] = [
  { key: 'companyName', labelKey: 'settings.brand.companyName' },
  { key: 'nameEn', labelKey: 'settings.brand.englishName' },
  { key: 'site', labelKey: 'settings.brand.website', mono: true },
  { key: 'business', labelKey: 'settings.brand.business' },
  { key: 'address', labelKey: 'settings.brand.address' },
] as const

const NAME_PLACEHOLDER = originalText('{姓名}')
const ROLE_PLACEHOLDER = originalText('{职位}')

/** Logo is embedded into the brand profile as a data URL — cap the source image so the row stays small. */
const LOGO_MAX_BYTES = 512 * 1024
const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml'
const LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])

const EMPTY_FORM: BrandForm = {
  companyName: '',
  nameEn: '',
  site: '',
  business: '',
  address: '',
  signature: '',
  logoUrl: '',
}

/** 接口以 400 拒绝了这份内容——与「服务不可用」是两回事。 */
class BrandProfileRejected extends Error {}

/** Section 4 — 品牌与签名 */
export function BrandSection() {
  const session = useWorkspaceSession()
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [form, setForm] = useState<BrandForm>(EMPTY_FORM)
  const [profileVersion, setProfileVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [savingInfo, setSavingInfo] = useState(false)
  const [savingSign, setSavingSign] = useState(false)
  const logoFileRef = useRef<HTMLInputElement>(null)

  /** Read a picked image into a data URL and stash it on the form; saved with the rest via 保存. */
  const handleLogoFile = async (file: File | null) => {
    if (!file) return
    if (!LOGO_TYPES.has(file.type)) {
      toast.error(tRef.current('settings.brand.logoBadType'))
      return
    }
    if (file.size > LOGO_MAX_BYTES) {
      toast.error(tRef.current('settings.brand.logoTooLarge'))
      return
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('read_failed'))
        reader.onload = () => resolve(String(reader.result))
        reader.readAsDataURL(file)
      })
      setForm((prev) => ({ ...prev, logoUrl: dataUrl }))
    } catch {
      toast.error(tRef.current('settings.brand.logoReadFailed'))
    }
  }

  useEffect(() => {
    let cancelled = false
    void fetch('/api/v1/brand-profile', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error('BRAND_PROFILE_REQUEST_FAILED')
        // 租户还没有品牌资料时，接口返回 200 但 body 长度为零。
        // 直接 response.json() 会抛 SyntaxError，被下面的 catch 当成读取失败，
        // 于是「还没填过」在界面上显示成「暂不可读取」。空 body 就是「还没有」。
        const text = await response.text()
        if (!text.trim()) return null
        return JSON.parse(text) as BrandProfileResponse | null
      })
      .then((profile) => {
        if (cancelled) return
        if (!profile) {
          setForm(EMPTY_FORM)
          setProfileVersion(0)
          return
        }
        setForm({
          companyName: profile.companyName,
          nameEn: profile.nameEn,
          site: profile.site,
          business: profile.business,
          address: profile.address,
          signature: profile.signature,
          logoUrl: profile.logoUrl,
        })
        setProfileVersion(profile.version)
      })
      .catch(() => {
        if (!cancelled) setLoadError(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [])

  const save = async (kind: 'info' | 'sign') => {
    const setLoading = kind === 'info' ? setSavingInfo : setSavingSign
    setLoading(true)
    try {
      const response = await fetch('/api/v1/brand-profile', {
        method: 'PATCH',
        credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, version: profileVersion }),
      })
      // 400 是「这份内容不合规」，不是「服务不可用」。两者提示同一句话，
      // 用户会去等它恢复，而实际上要做的是补一个签名。
      if (response.status === 400) throw new BrandProfileRejected()
      if (!response.ok) throw new Error('BRAND_PROFILE_SAVE_FAILED')
      const saved = await response.json() as BrandProfileResponse
      setProfileVersion(saved.version)
      setForm({
        companyName: saved.companyName,
        nameEn: saved.nameEn,
        site: saved.site,
        business: saved.business,
        address: saved.address,
        signature: saved.signature,
        logoUrl: saved.logoUrl,
      })
      toast.success(tRef.current('settings.brand.saved'), {
        description: kind === 'sign' ? tRef.current('settings.brand.savedSignatureDescription') : tRef.current('settings.brand.savedCompanyDescription'),
      })
    } catch (error) {
      if (error instanceof BrandProfileRejected) {
        toast.error(tRef.current('settings.brand.notSaved'), {
          description: form.signature.trim()
            ? tRef.current('settings.brand.invalidFields')
            : tRef.current('settings.brand.signatureRequired'),
        })
      } else {
        toast.error(tRef.current('settings.brand.saveUnavailable'), { description: tRef.current('settings.brand.saveUnavailableDescription') })
      }
    } finally {
      setLoading(false)
    }
  }

  /* 签名预览：占位符替换为当前用户 */
  const preview = session?.displayName
    ? form.signature.replaceAll(NAME_PLACEHOLDER, session.displayName)
    : form.signature

  return (
    <div className="flex flex-col gap-4">
      {/* 公司信息 */}
      <SettingsSection
        id="brand"
        title={t('settings.brand.title')}
        description={t('settings.brand.description')}
        actions={
          <Button
            size="sm"
            className="bg-pine-800 text-white hover:bg-pine-700"
            disabled={loading || savingInfo}
            onClick={() => void save('info')}
          >
            {savingInfo && <Loader2 size={14} className="animate-spin" />}
            {t('settings.brand.save')}
          </Button>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {COMPANY_FIELDS.map((f) => (
            <div key={f.key} className={f.key === 'address' ? 'sm:col-span-2' : ''}>
              <label htmlFor={`brand-${f.key}`} className="mb-1.5 block text-caption font-medium text-sand-700">{t(f.labelKey)}</label>
              <Input
                id={`brand-${f.key}`}
                value={form[f.key]}
                onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                className={f.mono ? 'border-sand-300 font-mono' : 'border-sand-300'}
              />
            </div>
          ))}
        </div>
        {loadError && <p className="mt-3 text-caption text-amber-700">{t('settings.brand.loadUnavailable')}</p>}

        {/* 品牌 Logo：上传文件（内嵌保存）或粘贴链接，随「保存」一并写入品牌资料 */}
        <div className="mt-4 rounded-md border border-sand-200 bg-sand-50 p-3">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-pine-950">
              {form.logoUrl.trim()
                ? <img src={form.logoUrl} alt={t('settings.brand.logo')} className="h-full w-full object-contain" />
                : <img src="./logo.svg" alt="" className="h-7 w-7" />}
            </span>
            <div className="flex-1">
              <p className="text-body-sm font-medium text-sand-900">{t('settings.brand.logo')}</p>
              <p className="text-caption text-sand-500">{t('settings.brand.logoDescription')}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <input
                ref={logoFileRef}
                type="file"
                accept={LOGO_ACCEPT}
                className="hidden"
                onChange={(e) => { void handleLogoFile(e.target.files?.[0] ?? null); e.target.value = '' }}
              />
              <Button
                size="sm"
                variant="outline"
                className="border-sand-300"
                onClick={() => logoFileRef.current?.click()}
              >
                <Upload size={14} />
                {t('settings.brand.logoUpload')}
              </Button>
              {form.logoUrl.trim() && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-sand-500 hover:text-sand-700"
                  onClick={() => setForm((prev) => ({ ...prev, logoUrl: '' }))}
                >
                  <X size={14} />
                  {t('settings.brand.logoRemove')}
                </Button>
              )}
            </div>
          </div>
          {/* 粘贴链接备选；已上传的内嵌图片体积很大，输入框只用于外链，故不回显 data URL */}
          <Input
            value={form.logoUrl.startsWith('data:') ? '' : form.logoUrl}
            onChange={(e) => setForm((prev) => ({ ...prev, logoUrl: e.target.value }))}
            placeholder={t('settings.brand.logoOrPaste')}
            className="mt-2 border-sand-300 font-mono text-caption"
          />
        </div>
      </SettingsSection>

      {/* Email 签名模板 */}
      <SettingsSection
        id="brand-sign"
        title={t('settings.brand.signatureTitle')}
        description={t('settings.brand.signatureDescription')}
        actions={
          <Button
            size="sm"
            className="bg-pine-800 text-white hover:bg-pine-700"
            disabled={loading || savingSign}
            onClick={() => void save('sign')}
          >
            {savingSign && <Loader2 size={14} className="animate-spin" />}
            {t('settings.brand.saveSignature')}
          </Button>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          {/* 源码编辑 */}
          <div>
            <label htmlFor="brand-signature" className="mb-1.5 block text-caption font-medium text-sand-700">
              {t('settings.brand.templateSource', { namePlaceholder: NAME_PLACEHOLDER, rolePlaceholder: ROLE_PLACEHOLDER })}
            </label>
            <Textarea
              id="brand-signature"
              value={form.signature}
              onChange={(e) => setForm((prev) => ({ ...prev, signature: e.target.value }))}
              className="min-h-[168px] border-sand-300 font-mono text-body-sm leading-6"
            />
          </div>
          {/* 实时预览 */}
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">{t('settings.brand.livePreview')}</label>
            <div className="min-h-[168px] rounded-md border border-sand-200 bg-sand-50 p-4">
              <div className="rounded-md border border-sand-200 bg-white p-4 shadow-card">
                {preview.split('\n').map((line, i) => (
                  <p
                    key={i}
                    className={
                      i === 0
                        ? 'text-body-sm font-semibold text-sand-900'
                        : 'mt-0.5 text-caption leading-5 text-sand-600'
                    }
                  >
                    {line}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>
    </div>
  )
}
