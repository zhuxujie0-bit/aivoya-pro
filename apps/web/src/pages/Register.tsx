import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { ArrowRight, Eye, EyeOff, Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { RegistrationError, registerAccount, type RegistrationErrorCode } from '@/lib/team/account-registry'
import { registeredAccountSession, setSession } from '@/lib/team/session'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import type { TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const inputClass = (invalid: boolean) =>
  cn(
    'h-11 w-full rounded-md border bg-white px-3.5 text-body text-sand-800 placeholder:text-sand-400 transition-all duration-fast',
    'focus:border-pine-600 focus:ring-2 focus:ring-pine-600/20 focus:outline-none',
    invalid ? 'border-danger' : 'border-sand-300',
  )

const REGISTRATION_ERROR_KEYS: Record<RegistrationErrorCode, TranslationKey> = {
  missing_field: 'auth.register.missingField',
  invalid_email: 'auth.register.invalidEmail',
  weak_password: 'auth.register.weakPassword',
  password_mismatch: 'auth.register.passwordMismatch',
  email_taken: 'auth.register.emailTaken',
}

type RegistrationDisplayError =
  | { kind: 'local'; key: TranslationKey }
  | { kind: 'source'; message: string }

function registrationDisplayError(error: unknown): RegistrationDisplayError {
  if (error instanceof RegistrationError) {
    return Object.hasOwn(REGISTRATION_ERROR_KEYS, error.code)
      ? { kind: 'local', key: REGISTRATION_ERROR_KEYS[error.code] }
      : { kind: 'source', message: error.message }
  }
  return { kind: 'local', key: 'auth.register.genericError' }
}

/** 自助注册页：新企业创建自己的工作台，注册人成为该工作台管理员。 */
export default function Register() {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const [company, setCompany] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [error, setError] = useState<RegistrationDisplayError | null>(null)
  const [loading, setLoading] = useState(false)

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (loading) return
    setError(null)
    setLoading(true)
    try {
      const account = registerAccount({ company, displayName, email, password, confirmPassword: confirm })
      setSession(registeredAccountSession(account))
      navigate('/')
    } catch (err) {
      setError(registrationDisplayError(err))
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-sand-50 px-6 py-10">
      <motion.div
        className="w-full max-w-[420px]"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: EASE }}
      >
        <div className="mb-6">
          <div className="flex items-center justify-between gap-4">
            <img src="./logo.svg" alt="Aivoya" className="h-10 w-10" />
            <LanguageToggle compact />
          </div>
          <h1 className="mt-4 text-h1 text-sand-900">{t('auth.register.title')}</h1>
          <p className="mt-1 text-body-sm text-sand-600">{t('auth.register.subtitle')}</p>
        </div>

        <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <Sparkles size={16} className="mt-0.5 shrink-0 text-amber-500" />
          <p className="text-caption text-sand-600">
            {t('auth.register.introPrefix')}<span className="font-semibold text-sand-800">{t('auth.register.admin')}</span>{t('auth.register.introSuffix')}
          </p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3" aria-label={t('auth.register.formLabel')}>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">{t('auth.register.companyName')}</label>
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder={t('auth.register.companyPlaceholder')}
              aria-label={t('auth.register.companyName')}
              className={inputClass(false)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">{t('auth.register.yourName')}</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={t('auth.register.namePlaceholder')}
              aria-label={t('auth.register.name')}
              className={inputClass(false)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">{t('auth.register.workEmail')}</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              aria-label={t('auth.register.workEmail')}
              autoComplete="email"
              className={cn(inputClass(false), 'font-mono')}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">{t('auth.register.password')}</label>
            <div className="relative">
              <input
                type={showPwd ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.register.passwordPlaceholder')}
                aria-label={t('auth.register.password')}
                autoComplete="new-password"
                className={cn(inputClass(false), 'pr-10')}
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-sand-400 hover:text-sand-600"
                aria-label={t(showPwd ? 'auth.register.hidePassword' : 'auth.register.showPassword')}
                tabIndex={-1}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-caption font-medium text-sand-700">{t('auth.register.confirmPassword')}</label>
            <input
              type={showPwd ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder={t('auth.register.confirmPlaceholder')}
              aria-label={t('auth.register.confirmPassword')}
              autoComplete="new-password"
              className={inputClass(false)}
            />
          </div>

          {error && <p className="text-caption text-danger" role="alert">{error.kind === 'local' ? t(error.key) : error.message}</p>}

          <button
            type="submit"
            disabled={loading}
            className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-pine-800 text-body-sm font-semibold text-white transition-all duration-fast hover:bg-pine-700 active:scale-[0.99] disabled:opacity-80"
          >
            {loading ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                {t('auth.register.creating')}
              </>
            ) : (
              <>
                {t('auth.register.submit')}
                <ArrowRight size={15} />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-body-sm text-sand-600">
          {t('auth.register.haveAccount')}
          <Link to="/login" className="ml-1 cursor-pointer font-medium text-pine-700 hover:text-pine-600">
            {t('auth.register.backToLogin')}
          </Link>
        </p>
      </motion.div>
    </div>
  )
}
