import { describe, expect, it } from 'vitest'
import { deriveEmails, normalizeDomain, splitName } from './email-derivation.js'

describe('splitName', () => {
  it('取首尾两段作为 first/last', () => {
    expect(splitName('John Smith')).toEqual({ first: 'john', last: 'smith' })
    expect(splitName('Mary Anne Johnson')).toEqual({ first: 'mary', last: 'johnson' })
  })

  it('去音标、去撇号、去头衔与竖线后缀', () => {
    expect(splitName('José García')).toEqual({ first: 'jose', last: 'garcia' })
    expect(splitName("Sean O'Brien")).toEqual({ first: 'sean', last: 'obrien' })
    expect(splitName('Anna Lee, MBA')).toEqual({ first: 'anna', last: 'lee' })
    expect(splitName('David Chen | Head of Purchasing')).toEqual({ first: 'david', last: 'chen' })
    expect(splitName('Robert Downey Jr')).toEqual({ first: 'robert', last: 'downey' })
  })

  it('只有单名时退化为 first', () => {
    expect(splitName('Madonna')).toEqual({ first: 'madonna' })
  })

  it('全是噪声时返回空', () => {
    expect(splitName('🚀🚀')).toEqual({})
  })
})

describe('normalizeDomain', () => {
  it('去协议/www/路径', () => {
    expect(normalizeDomain('https://www.example.com/about')).toBe('example.com')
    expect(normalizeDomain('Example.COM')).toBe('example.com')
    expect(normalizeDomain('sub.example.co.uk')).toBe('sub.example.co.uk')
  })

  it('非法域返回 undefined', () => {
    expect(normalizeDomain('not a domain')).toBeUndefined()
    expect(normalizeDomain('')).toBeUndefined()
    expect(normalizeDomain('localhost')).toBeUndefined()
  })
})

describe('deriveEmails', () => {
  it('两段姓名给三种北美格式', () => {
    expect(deriveEmails('John Smith', 'acme.com')).toEqual([
      'john.smith@acme.com',
      'john@acme.com',
      'smith.john@acme.com',
    ])
  })

  it('接受 URL 形式的域名', () => {
    expect(deriveEmails('Jane Doe', 'https://www.acme.com/team')).toEqual([
      'jane.doe@acme.com',
      'jane@acme.com',
      'doe.jane@acme.com',
    ])
  })

  it('只有名时只给 first@', () => {
    expect(deriveEmails('Madonna', 'acme.com')).toEqual(['madonna@acme.com'])
  })

  it('无名或无域时返回空', () => {
    expect(deriveEmails('🚀', 'acme.com')).toEqual([])
    expect(deriveEmails('John Smith', 'not-a-domain')).toEqual([])
  })
})
