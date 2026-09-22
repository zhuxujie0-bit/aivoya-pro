import { describe, expect, it } from 'vitest'
import { isInternalStaffEmail } from './internal-staff'

/**
 * 这组用例守的是「买家情报源只给自己人看」这条可见性规则的边界。
 * 判据刻意与角色/权限无关——客户租户里的管理员也是管理员，但不该看到这一块。
 */
describe('内部员工邮箱判定', () => {
  it.each([
    'admin@szyqai.com',
    'ljp@szyqai.com',
    'Tony@SZYQAI.com',        // 大小写不敏感
    'someone@mail.szyqai.com', // 子域名
    'a@yqsz.cn',
  ])('%s 是内部账号', (email) => {
    expect(isInternalStaffEmail(email)).toBe(true)
  })

  it.each([
    'buyer@example.com',
    'admin@aivoya.local',
    'user@qq.com',
  ])('%s 是外部账号', (email) => {
    expect(isInternalStaffEmail(email)).toBe(false)
  })

  it('域名里只是「含有」标识不算——挡住 fakeszyq.com 这类冒用', () => {
    // 用 startsWith 而不是 includes 的全部理由就在这一条。
    expect(isInternalStaffEmail('a@fakeszyq.com')).toBe(false)
    expect(isInternalStaffEmail('a@notyqsz.net')).toBe(false)
  })

  it('本地部分叫 szyq 不算——只看 @ 之后', () => {
    // 否则任何人注册一个 szyq@自家域名 就能看到内部内容。
    expect(isInternalStaffEmail('szyq@example.com')).toBe(false)
    expect(isInternalStaffEmail('yqsz@gmail.com')).toBe(false)
  })

  it.each([null, undefined, '', '   ', 'no-at-sign', '@nolocal.com', 'trailing@'])(
    '%j 这种取不到域名的输入一律判为非内部',
    (email) => {
      expect(isInternalStaffEmail(email)).toBe(false)
    },
  )
})
