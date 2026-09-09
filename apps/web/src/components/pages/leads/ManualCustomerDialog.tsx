import { useEffect, useRef, useState, useLayoutEffect } from "react"
import { Loader2, UserPlus } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createManualCustomer, normalizeTask3ApiBaseUrl, type ManualCustomerInput } from "@/lib/search-leads/client"
import { normalizeWebsiteUrl } from "@/lib/url/normalize-website-url"
import { useLanguage } from "@/i18n/LanguageProvider"
import type { TranslationKey, TranslationVars } from "@/i18n/types"

interface ManualCustomerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (input: { lead: unknown; duplicate: boolean }) => void
}

const EMPTY_FORM: ManualCustomerInput = {
  company: { name: "" },
  contact: { fullName: "" },
}

type FieldName =
  | "company.name" | "company.website" | "company.category" | "company.country"
  | "company.state" | "company.city" | "company.address" | "company.phone"
  | "contact.fullName" | "contact.title" | "contact.email" | "contact.phone" | "contact.linkedinUrl"

const FIELD_LIMITS: Record<FieldName, number> = {
  "company.name": 160,
  "company.website": 2048,
  "company.category": 120,
  "company.country": 120,
  "company.state": 120,
  "company.city": 120,
  "company.address": 500,
  "company.phone": 120,
  "contact.fullName": 160,
  "contact.title": 120,
  "contact.email": 254,
  "contact.phone": 120,
  "contact.linkedinUrl": 2048,
}

type LocalMessage = { origin: "local"; key: TranslationKey; vars?: TranslationVars }
type SubmitMessage = LocalMessage | { origin: "source"; text: string }

export function ManualCustomerDialog({ open, onOpenChange, onSaved }: ManualCustomerDialogProps) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [form, setForm] = useState<ManualCustomerInput>(EMPTY_FORM)
  const [errors, setErrors] = useState<Partial<Record<FieldName, LocalMessage>>>({})
  const [submitError, setSubmitError] = useState<SubmitMessage | null>(null)
  const [saving, setSaving] = useState(false)
  const mountedRef = useRef(true)
  const activeSubmissionRef = useRef<number | null>(null)
  const dismissedSubmissionRef = useRef<number | null>(null)
  const submissionIdRef = useRef(0)

  useEffect(() => () => { mountedRef.current = false }, [])
  useEffect(() => {
    if (!open) dismissedSubmissionRef.current = activeSubmissionRef.current
  }, [open])

  const updateField = (field: FieldName, value: string) => {
    const [group, key] = field.split(".") as ["company" | "contact", string]
    setForm((current) => ({
      ...current,
      [group]: { ...current[group], [key]: value },
    }))
    setErrors((current) => ({ ...current, [field]: undefined }))
    setSubmitError(null)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) dismissedSubmissionRef.current = activeSubmissionRef.current
    onOpenChange(nextOpen)
  }

  const save = async () => {
    if (activeSubmissionRef.current !== null) return
    const validationErrors = validate(form)
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors)
      return
    }

    const submissionId = ++submissionIdRef.current
    activeSubmissionRef.current = submissionId
    dismissedSubmissionRef.current = null
    setSaving(true)
    setSubmitError(null)
    try {
      const result = await createManualCustomer(normalizeFormUrls(form), {
        apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
      })
      if (!isCurrentSubmission(mountedRef, activeSubmissionRef, dismissedSubmissionRef, submissionId)) return
      if (!result.ok) {
        setSubmitError(result.error?.message
          ? { origin: "source", text: result.error.message }
          : { origin: "local", key: "leads.customerSaveFailed" })
        return
      }
      onSaved({ lead: result.lead, duplicate: result.duplicate })
      setForm(EMPTY_FORM)
      setErrors({})
      onOpenChange(false)
      toast.success(tRef.current(result.duplicate ? "leads.customerUpdated" : "leads.customerAdded"))
    } catch (error) {
      if (isCurrentSubmission(mountedRef, activeSubmissionRef, dismissedSubmissionRef, submissionId)) {
        setSubmitError(error instanceof Error
          ? { origin: "source", text: error.message }
          : { origin: "local", key: "leads.customerSaveFailed" })
      }
    } finally {
      if (mountedRef.current && activeSubmissionRef.current === submissionId) {
        activeSubmissionRef.current = null
        setSaving(false)
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-xl sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserPlus size={18} className="text-pine-700" />{t('leads.addCustomer')}</DialogTitle>
          <DialogDescription>{t('leads.manualCustomerDescription')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-1">
          <section aria-labelledby="manual-customer-company">
            <h3 id="manual-customer-company" className="text-body-sm font-semibold text-sand-900">{t('leads.companyInformation')}</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t('leads.companyName')} field="company.name" value={form.company.name} error={renderMessage(errors["company.name"], t)} onChange={updateField} required />
              <Field label={t('leads.companyWebsite')} field="company.website" value={form.company.website ?? ""} error={renderMessage(errors["company.website"], t)} onChange={updateField} type="url" placeholder="https://example.com" />
              <Field label={t('leads.industryCategory')} field="company.category" value={form.company.category ?? ""} error={renderMessage(errors["company.category"], t)} onChange={updateField} />
              <Field label={t('leads.country')} field="company.country" value={form.company.country ?? ""} error={renderMessage(errors["company.country"], t)} onChange={updateField} />
              <Field label={t('leads.stateProvince')} field="company.state" value={form.company.state ?? ""} error={renderMessage(errors["company.state"], t)} onChange={updateField} />
              <Field label={t('leads.city')} field="company.city" value={form.company.city ?? ""} error={renderMessage(errors["company.city"], t)} onChange={updateField} />
              <Field label={t('leads.address')} field="company.address" value={form.company.address ?? ""} error={renderMessage(errors["company.address"], t)} onChange={updateField} />
              <Field label={t('leads.companyPhone')} field="company.phone" value={form.company.phone ?? ""} error={renderMessage(errors["company.phone"], t)} onChange={updateField} type="tel" />
            </div>
          </section>

          <section aria-labelledby="manual-customer-contact">
            <h3 id="manual-customer-contact" className="text-body-sm font-semibold text-sand-900">{t('leads.primaryContact')}</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t('leads.contactName')} field="contact.fullName" value={form.contact.fullName} error={renderMessage(errors["contact.fullName"], t)} onChange={updateField} required />
              <Field label={t('leads.jobTitle')} field="contact.title" value={form.contact.title ?? ""} error={renderMessage(errors["contact.title"], t)} onChange={updateField} />
              <Field label={t('leads.email')} field="contact.email" value={form.contact.email ?? ""} error={renderMessage(errors["contact.email"], t)} onChange={updateField} type="email" />
              <Field label={t('leads.contactPhone')} field="contact.phone" value={form.contact.phone ?? ""} error={renderMessage(errors["contact.phone"], t)} onChange={updateField} type="tel" />
              <Field label={t('leads.linkedinUrl')} field="contact.linkedinUrl" value={form.contact.linkedinUrl ?? ""} error={renderMessage(errors["contact.linkedinUrl"], t)} onChange={updateField} type="url" placeholder="https://www.linkedin.com/in/..." className="sm:col-span-2" />
            </div>
          </section>

          {submitError && <p role="alert" className="rounded-md border border-danger/20 bg-danger-bg px-3 py-2 text-caption text-danger">{submitError.origin === "local" ? t(submitError.key, submitError.vars) : submitError.text}</p>}
        </div>

        <DialogFooter>
          <Button variant="ghost" className="text-sand-600" disabled={saving} onClick={() => handleOpenChange(false)}>{t('leads.cancel')}</Button>
          <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={saving} onClick={() => void save()}>
            {saving && <Loader2 size={14} className="animate-spin" />}{t(saving ? 'leads.saving' : 'leads.saveCustomer')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Field({
  label, field, value, error, onChange, required = false, type = "text", placeholder, className,
}: {
  label: string
  field: FieldName
  value: string
  error?: string
  onChange: (field: FieldName, value: string) => void
  required?: boolean
  type?: string
  placeholder?: string
  className?: string
}) {
  const id = `manual-customer-${field.replace(".", "-")}`
  return (
    <div className={className}>
      <Label htmlFor={id} className="text-caption text-sand-700">{label}{required && <span aria-hidden="true" className="text-danger"> *</span>}</Label>
      <Input id={id} type={type} value={value} placeholder={placeholder} aria-invalid={Boolean(error)} aria-required={required || undefined} aria-describedby={error ? `${id}-error` : undefined} onChange={(event) => onChange(field, event.target.value)} className="mt-1.5 border-sand-300 bg-white" />
      {error && <p id={`${id}-error`} className="mt-1 text-caption text-danger">{error}</p>}
    </div>
  )
}

function validate(form: ManualCustomerInput): Partial<Record<FieldName, LocalMessage>> {
  const errors: Partial<Record<FieldName, LocalMessage>> = {}
  const values: Array<[FieldName, string | undefined]> = [
    ["company.name", form.company.name], ["company.website", form.company.website], ["company.category", form.company.category],
    ["company.country", form.company.country], ["company.state", form.company.state], ["company.city", form.company.city],
    ["company.address", form.company.address], ["company.phone", form.company.phone], ["contact.fullName", form.contact.fullName],
    ["contact.title", form.contact.title], ["contact.email", form.contact.email], ["contact.phone", form.contact.phone],
    ["contact.linkedinUrl", form.contact.linkedinUrl],
  ]
  for (const [field, value] of values) {
    const normalized = normalizeForValidation(value)
    if (field === "company.name" && !normalized) errors[field] = { origin: "local", key: "leads.companyNameRequired" }
    if (field === "contact.fullName" && !normalized) errors[field] = { origin: "local", key: "leads.contactNameRequired" }
    if (normalized && normalized.length > FIELD_LIMITS[field]) errors[field] = { origin: "local", key: "leads.maxCharacters", vars: { count: FIELD_LIMITS[field] } }
  }
  if (form.company.website?.trim() && !normalizeWebsiteUrl(form.company.website)) errors["company.website"] = { origin: "local", key: "leads.validHttpUrlRequired" }
  if (form.contact.linkedinUrl?.trim() && !normalizeWebsiteUrl(form.contact.linkedinUrl)) errors["contact.linkedinUrl"] = { origin: "local", key: "leads.validHttpUrlRequired" }
  if (form.contact.email?.trim() && !isBusinessEmail(form.contact.email)) errors["contact.email"] = { origin: "local", key: "leads.validBusinessEmailRequired" }
  return errors
}

function renderMessage(message: LocalMessage | undefined, t: ReturnType<typeof useLanguage>['t']): string | undefined {
  return message ? t(message.key, message.vars) : undefined
}

function normalizeFormUrls(form: ManualCustomerInput): ManualCustomerInput {
  return {
    company: {
      ...form.company,
      ...(form.company.website?.trim() ? { website: normalizeWebsiteUrl(form.company.website) ?? undefined } : {}),
    },
    contact: {
      ...form.contact,
      ...(form.contact.linkedinUrl?.trim() ? { linkedinUrl: normalizeWebsiteUrl(form.contact.linkedinUrl) ?? undefined } : {}),
    },
  }
}

function isBusinessEmail(value: string): boolean {
  const normalized = normalizeForValidation(value).toLowerCase()
  const separator = normalized.lastIndexOf("@")
  const local = normalized.slice(0, separator)
  const domain = normalized.slice(separator + 1)
  const labels = domain.split(".")
  return separator > 0 && /^[^\s@.]+(?:\.[^\s@.]+)*$/u.test(local) && labels.length >= 2 &&
    labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/u.test(label)) && /[a-z]/u.test(labels.at(-1) ?? "")
}

function normalizeForValidation(value: string | undefined): string {
  return value?.trim().replace(/\s+/g, " ") ?? ""
}

function isCurrentSubmission(
  mountedRef: { current: boolean },
  activeSubmissionRef: { current: number | null },
  dismissedSubmissionRef: { current: number | null },
  submissionId: number,
): boolean {
  return mountedRef.current && activeSubmissionRef.current === submissionId && dismissedSubmissionRef.current !== submissionId
}
