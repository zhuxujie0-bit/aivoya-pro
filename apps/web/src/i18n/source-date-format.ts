type SourceDatePrecision = 'month' | 'day' | 'minute'

interface ParsedSourceDate {
  date: Date
  precision: SourceDatePrecision
}

export function formatSourceDate(
  value: string,
  formatter: (value: Date | number, options?: Intl.DateTimeFormatOptions) => string,
): string | null {
  const parsed = parseSourceDate(value)
  if (!parsed) return null
  const options: Intl.DateTimeFormatOptions = parsed.precision === 'month'
    ? { year: 'numeric', month: 'short', timeZone: 'UTC' }
    : parsed.precision === 'minute'
      ? { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }
      : { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }
  return formatter(parsed.date, options)
}

function parseSourceDate(value: string): ParsedSourceDate | null {
  const month = /^(\d{4})-(\d{2})$/.exec(value)
  if (month) return validatedUtcDate(Number(month[1]), Number(month[2]), 1, 'month')

  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (day) return validatedUtcDate(Number(day[1]), Number(day[2]), Number(day[3]), 'day')

  const dateTime = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(value)
  if (!dateTime) return null
  const year = Number(dateTime[1])
  const monthValue = Number(dateTime[2])
  const dayValue = Number(dateTime[3])
  const hour = Number(dateTime[4])
  const minute = Number(dateTime[5])
  const second = Number(dateTime[6] ?? 0)
  const zone = dateTime[8]
  if (!validatedUtcDate(year, monthValue, dayValue, 'day') || hour > 23 || minute > 59 || second > 59) return null
  if (zone && zone !== 'Z') {
    const offset = /[+-](\d{2}):?(\d{2})/.exec(zone)
    if (!offset || Number(offset[1]) > 23 || Number(offset[2]) > 59) return null
  }
  const normalized = value.replace(' ', 'T')
  const parsed = new Date(zone ? normalized : `${normalized}Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return { date: parsed, precision: 'minute' }
}

function validatedUtcDate(
  year: number,
  month: number,
  day: number,
  precision: SourceDatePrecision,
): ParsedSourceDate | null {
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null
  return { date: parsed, precision }
}
