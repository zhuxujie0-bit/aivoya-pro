import { useState } from 'react'
import { BadgeCheck, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { CURRENT_USER, TENANT } from '@/data/mock'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { SettingsSection } from './Section'

interface CompanyField { key: string; label: string; value: string; mono?: boolean }

const COMPANY_FIELDS: readonly CompanyField[] = [
  { key: 'name', label: '公司名称', value: TENANT.name },
  { key: 'nameEn', label: '英文名', value: 'Jingcheng Automotive Components Co., Ltd.' },
  { key: 'site', label: '官网', value: 'www.jingcheng-auto.com', mono: true },
  { key: 'business', label: '主营', value: TENANT.business },
  { key: 'address', label: '地址', value: '浙江省宁波市鄞州区姜山工业园区 18 号' },
] as const

const DEFAULT_SIGNATURE = `{姓名} · {职位}
宁波精成汽车部件有限公司 | Jingcheng Automotive
电话 +86 574 8765 4321 · www.jingcheng-auto.com
IATF16949 认证 · 精密冲压件 / 精冲模具`

/** Section 4 — 品牌与签名 */
export function BrandSection() {
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(COMPANY_FIELDS.map((f) => [f.key, f.value])),
  )
  const [savingInfo, setSavingInfo] = useState(false)
  const [signature, setSignature] = useState(DEFAULT_SIGNATURE)
  const [savingSign, setSavingSign] = useState(false)

  const save = (kind: 'info' | 'sign') => {
    const setLoading = kind === 'info' ? setSavingInfo : setSavingSign
    setLoading(true)
    window.setTimeout(() => {
      setLoading(false)
      toast.success('设置已保存', {
        description: kind === 'sign' ? 'AI 生成内容将自动附加此签名与退订链接' : '公司信息已同步至全部外发模板',
      })
    }, 700)
  }

  /* 签名预览：占位符替换为当前用户 */
  const preview = signature
    .replaceAll('{姓名}', CURRENT_USER.name)
    .replaceAll('{职位}', CURRENT_USER.title)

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
            disabled={savingInfo}
            onClick={() => save('info')}
          >
            {savingInfo && <Loader2 size={14} className="animate-spin" />}
            保存
          </Button>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {COMPANY_FIELDS.map((f) => (
            <div key={f.key} className={f.key === 'address' ? 'sm:col-span-2' : ''}>
              <label className="mb-1.5 block text-caption font-medium text-sand-700">{f.label}</label>
              <Input
                value={form[f.key]}
                onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                className={f.mono ? 'border-sand-300 font-mono' : 'border-sand-300'}
              />
            </div>
          ))}
        </div>

        {/* 品牌资产行 */}
        <div className="mt-4 flex items-center gap-3 rounded-md border border-sand-200 bg-sand-50 p-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-pine-950">
            <img src="./logo.svg" alt="Aivoya" className="h-7 w-7" />
          </span>
          <div className="flex-1">
            <p className="text-body-sm font-medium text-sand-900">品牌 Logo</p>
            <p className="text-caption text-sand-500">SVG · 用于 Landing Page 与邮件页眉</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success('上传组件已就绪', { description: '支持 SVG / PNG，建议 96×96 以上' })}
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
            disabled={savingSign}
            onClick={() => save('sign')}
          >
            {savingSign && <Loader2 size={14} className="animate-spin" />}
            保存签名
          </Button>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          {/* 源码编辑 */}
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">
              模板源码（支持 {'{姓名}'} / {'{职位}'} 占位符）
            </label>
            <Textarea
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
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
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-sand-100 pt-2.5">
                  <span className="flex items-center gap-1 rounded-full bg-pine-100 px-2 py-0.5 text-[11px] font-medium text-pine-700">
                    <BadgeCheck size={11} />
                    IATF16949 认证
                  </span>
                  <span className="rounded-full bg-sand-100 px-2 py-0.5 text-[11px] text-sand-600">精密冲压件</span>
                  <span className="rounded-full bg-sand-100 px-2 py-0.5 text-[11px] text-sand-600">精冲模具</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>
    </div>
  )
}
