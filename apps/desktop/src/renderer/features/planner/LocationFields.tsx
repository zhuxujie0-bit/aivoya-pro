import { useMemo } from 'react'
import { countryOptions } from './countries.js'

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
  const countries = useMemo(() => countryOptions(), [])
  return <div className="location-fields">
    <label>国家
      <input
        list="country-options"
        value={country}
        placeholder="例如：德国 / Germany"
        onChange={(event) => onChange({ country: event.target.value, city, radiusKm })}
      />
      <datalist id="country-options">
        {countries.map((item) => <option key={item.code} value={item.en}>{item.zh} · {item.code}</option>)}
      </datalist>
    </label>
    <label>城市或地区
      <input
        value={city}
        placeholder="例如：Stuttgart"
        onChange={(event) => onChange({ country, city: event.target.value, radiusKm })}
      />
    </label>
    <div className="radius-row"><span>地图范围</span>{[10, 25, 50].map((value) => <button
      type="button"
      key={value}
      aria-pressed={radiusKm === value}
      disabled={!city.trim()}
      onClick={() => onChange({ country, city, radiusKm: value })}
    >{value} km{value === 50 && <small>推荐</small>}</button>)}</div>
  </div>
}
