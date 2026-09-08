import { useEffect, useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import type { BrandProfileResponse } from '@aivoya/contracts'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { SettingsSection } from './Section'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'

interface BrandForm {
  companyName: string
  nameEn: string
  site: string
  business: string
  address: string
  signature: string
}

interface CompanyField { key: keyof BrandForm; label: string; mono?: boolean }

const COMPANY_FIELDS: readonly CompanyField[] = [
  { key: 'companyName', label: '公司名称' },
  { key: 'nameEn', label: '英文名' },
  { key: 'site', label: '官网', mono: true },
  { key: 'business', label: '主营' },
  { key: 'address', label: '地址' },
] as const

const EMPTY_FORM: BrandForm = {
  companyName: '',
  nameEn: '',
  site: '',
  business: '',
  address: '',
  signature: '',
}

/** 接口以 400 拒绝了这份内容——与「服务不可用」是两回事。 */
class BrandProfileRejected extends Error {}

/** Section 4 — 品牌与签名 */
export function BrandSection() {
  const session = useWorkspaceSession()
  const [form, setForm] = useState<BrandForm>(EMPTY_FORM)
  const [profileVersion, setProfileVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [savingInfo, setSavingInfo] = useState(false)
  const [savingSign, setSavingSign] = useState(false)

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
      })
      toast.success('设置已保存', {
        description: kind === 'sign' ? 'AI 生成内容将自动附加此签名与退订链接' : '公司信息已同步至全部外发模板',
      })
    } catch (error) {
      if (error instanceof BrandProfileRejected) {
        toast.error('未保存', {
          description: form.signature.trim()
            ? '公司名称与签名不能为空，请检查后重试'
            : '签名不能为空——它会附在全部外发内容末尾。请先填写下方「邮件签名」再保存',
        })
      } else {
        toast.error('暂不可保存', { description: '品牌资料接口暂不可用，请稍后重试' })
      }
    } finally {
      setLoading(false)
    }
  }

  /* 签名预览：占位符替换为当前用户 */
  const preview = session?.displayName
    ? form.signature.replaceAll('{姓名}', session.displayName)
    : form.signature

  return (
    <div className="flex flex-col gap-4">
      {/* 公司信息 */}
      <SettingsSection
        id="brand"
        title="品牌与签名 · 公司信息"
        description="用于外发内容落款、Landing Page 页脚与海关备案信息"
        actions={
          <Button
            size="sm"
            className="bg-pine-800 text-white hover:bg-pine-700"
            disabled={loading || savingInfo}
            onClick={() => void save('info')}
          >
            {savingInfo && <Loader2 size={14} className="animate-spin" />}
            保存
          </Button>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {COMPANY_FIELDS.map((f) => (
            <div key={f.key} className={f.key === 'address' ? 'sm:col-span-2' : ''}>
              <label htmlFor={`brand-${f.key}`} className="mb-1.5 block text-caption font-medium text-sand-700">{f.label}</label>
              <Input
                id={`brand-${f.key}`}
                value={form[f.key]}
                onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                className={f.mono ? 'border-sand-300 font-mono' : 'border-sand-300'}
              />
            </div>
          ))}
        </div>
        {loadError && <p className="mt-3 text-caption text-amber-700">品牌资料暂不可读取，当前为空表单。</p>}

        {/* 品牌资产行 */}
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-md border border-sand-200 bg-sand-50 p-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-pine-950">
            <img src="./logo.svg" alt="Aivoya" className="h-7 w-7" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-sand-900">品牌 Logo</p>
            <p className="text-caption text-sand-500">SVG · 用于 Landing Page 与邮件页眉</p>
          </div>
          <Button
            className="ml-auto"
            variant="ghost"
            size="sm"
            onClick={() => toast.info('上传功能暂未接入', { description: 'Logo 上传接口接入后开放' })}
          >
            <Upload size={14} />
            上传替换
          </Button>
        </div>
      </SettingsSection>

      {/* Email 签名模板 */}
      <SettingsSection
        id="brand-sign"
        title="Email 签名模板"
        description="AI 生成内容将自动附加此签名与退订链接"
        actions={
          <Button
            size="sm"
            className="bg-pine-800 text-white hover:bg-pine-700"
            disabled={loading || savingSign}
            onClick={() => void save('sign')}
          >
            {savingSign && <Loader2 size={14} className="animate-spin" />}
            保存签名
          </Button>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          {/* 源码编辑 */}
          <div>
            <label htmlFor="brand-signature" className="mb-1.5 block text-caption font-medium text-sand-700">
              模板源码（支持 {'{姓名}'} / {'{职位}'} 占位符）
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
            <label className="mb-1.5 block text-caption font-medium text-sand-700">实时预览</label>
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
