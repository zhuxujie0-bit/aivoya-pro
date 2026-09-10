import { useMemo } from 'react'
import { countryOptions } from './countries.js'
import { useLocale, useT } from '../../i18n/use-locale.js'

export function LocationFields({
  country,
  city,
  radiusKm,
  onChange,
}: {
  readonly country: string
  readonly city: string
  readonly radiusKm: number
  readonly onChange: (value: { country: string; city: string; radiusKm: number }) => void
}) {
  const t = useT()
  const locale = useLocale()
  const countries = useMemo(() => countryOptions(), [])
  return <div className="location-fields">
    <label>{t('lf.country')}
      <input
        list="country-options"
        value={country}
        placeholder={t('lf.countryPlaceholder')}
        onChange={(event) => onChange({ country: event.target.value, city, radiusKm })}
      />
      <datalist id="country-options">
        {countries.map((item) => <option key={item.code} value={item.en}>{locale === 'zh-CN' ? item.zh : item.en} · {item.code}</option>)}
      </datalist>
    </label>
    <label>{t('lf.city')}
      <input
        value={city}
        placeholder={t('lf.cityPlaceholder')}
        onChange={(event) => onChange({ country, city: event.target.value, radiusKm })}
      />
    </label>
    <div className="radius-row"><span>{t('lf.mapRange')}</span>{[10, 25, 50].map((value) => <button
      type="button"
      key={value}
      aria-pressed={radiusKm === value}
      disabled={!city.trim()}
      onClick={() => onChange({ country, city, radiusKm: value })}
    >{value} km{value === 50 && <small>{t('lf.recommended')}</small>}</button>)}</div>
  </div>
}
