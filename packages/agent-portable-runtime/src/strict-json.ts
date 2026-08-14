export class PortableStrictJsonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortableStrictJsonError'
  }
}

/** Parses JSON while rejecting duplicate decoded object keys at every depth. */
export function parsePortableJson(text: string): unknown {
  let position = 0

  const fail = (message: string): never => {
    throw new PortableStrictJsonError(message)
  }
  const skipWhitespace = () => {
    while (position < text.length && ' \t\n\r'.includes(text[position]!)) position += 1
  }
  const parseString = (): string => {
    const start = position
    position += 1
    while (position < text.length) {
      const character = text[position]
      if (character === '"') {
        position += 1
        try {
          return JSON.parse(text.slice(start, position)) as string
        } catch {
          return fail('invalid JSON string')
        }
      }
      if (character === '\\') {
        position += 2
      } else {
        if ((character?.codePointAt(0) ?? 0) < 0x20) fail('unescaped JSON control character')
        position += 1
      }
    }
    return fail('unterminated JSON string')
  }
  const parseNumber = (): number => {
    const match = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(position))
    if (!match) return fail('invalid JSON value')
    position += match[0].length
    return JSON.parse(match[0]) as number
  }
  const parseValue = (path: string): unknown => {
    skipWhitespace()
    const character = text[position]
    if (character === '{') {
      position += 1
      const value = Object.create(null) as Record<string, unknown>
      const keys = new Set<string>()
      skipWhitespace()
      if (text[position] === '}') {
        position += 1
        return value
      }
      while (true) {
        skipWhitespace()
        if (text[position] !== '"') return fail('JSON object key must be a string')
        const key = parseString()
        if (keys.has(key)) return fail(`duplicate JSON object key at ${path || 'root'}`)
        keys.add(key)
        skipWhitespace()
        if (text[position] !== ':') return fail('missing JSON object colon')
        position += 1
        value[key] = parseValue(path ? `${path}.${key}` : key)
        skipWhitespace()
        if (text[position] === ',') {
          position += 1
          continue
        }
        if (text[position] === '}') {
          position += 1
          return value
        }
        return fail('missing JSON object comma or closing brace')
      }
    }
    if (character === '[') {
      position += 1
      const value: unknown[] = []
      skipWhitespace()
      if (text[position] === ']') {
        position += 1
        return value
      }
      while (true) {
        value.push(parseValue(`${path}[${value.length}]`))
        skipWhitespace()
        if (text[position] === ',') {
          position += 1
          continue
        }
        if (text[position] === ']') {
          position += 1
          return value
        }
        return fail('missing JSON array comma or closing bracket')
      }
    }
    if (character === '"') return parseString()
    if (text.startsWith('true', position)) {
      position += 4
      return true
    }
    if (text.startsWith('false', position)) {
      position += 5
      return false
    }
    if (text.startsWith('null', position)) {
      position += 4
      return null
    }
    return parseNumber()
  }

  const value = parseValue('')
  skipWhitespace()
  if (position !== text.length) fail('trailing JSON content')
  return value
}
