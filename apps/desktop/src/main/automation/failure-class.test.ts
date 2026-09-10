import { describe, expect, it } from 'vitest'
import { classifyFailure } from './failure-class.js'

// 每条都取自真实排查：任务失败时遥测只有 COLLECTION_FAILED 一个码，
// 得手写脚本查库才知道是数据库约束还是网络问题。
describe('失败归类', () => {
  it.each([
    ['UNIQUE constraint failed: candidate_sources.source_id', 'db_constraint'],
    ['FOREIGN KEY constraint failed', 'db_constraint'],
    ['SITE_PAGE_TIMEOUT', 'timeout'],
    ['PAGE_SCRIPT_TIMEOUT', 'timeout'],
    ["ERR_ABORTED (-3) loading 'https://www.google.com/search?q=x'", 'aborted'],
    [" (-3) loading 'https://example.com/'", 'aborted'],
    ["ERR_INTERNET_DISCONNECTED loading 'https://www.google.com/'", 'network'],
    ["ERR_FAILED (-2) loading 'https://www.google.com/search'", 'network'],
    ['BROWSER_NAVIGATION_FORBIDDEN', 'browser'],
    ['something nobody has seen before', 'unknown'],
  ])('%s → %s', (message, expected) => {
    expect(classifyFailure(new Error(message))).toBe(expected)
  })

  it('非 Error 也能归类，不会抛', () => {
    expect(classifyFailure(undefined)).toBe('unknown')
    expect(classifyFailure('UNIQUE constraint failed: x')).toBe('db_constraint')
  })

  it('超时优先于中断：两者同时出现时超时更能说明问题', () => {
    // ERR_ABORTED 常常是超时后的副作用，先判超时才不会把根因盖住。
    expect(classifyFailure(new Error('SITE_PAGE_TIMEOUT after ERR_ABORTED (-3)'))).toBe('timeout')
  })
})
