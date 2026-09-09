import { describe, expect, it } from 'vitest'
import { zhCN, type MessageKey } from './messages.zh.js'
import { enUS } from './messages.en.js'
import { formatMessage, translate } from './i18n.js'
import { AUTH_MESSAGE_CODES } from '../../shared/ipc.js'

// 语言表是纯数据，最容易出的错是「加了中文键忘了补英文」和「英文栏里粘了中文」。
// 类型层挡得住前者，挡不住后者——所以这里再守一道。
describe('语言表', () => {
  const keys = Object.keys(zhCN) as MessageKey[]

  it('英文表覆盖每一个键', () => {
    // 类型上已经保证；运行时再断言一次，防 `as any` 之类的绕过。
    expect(Object.keys(enUS).sort()).toEqual(keys.slice().sort())
  })

  it('英文表里不含中文字符', () => {
    // 抓漏翻：复制粘贴时把中文原样留在了英文栏。
    // 例外：语言选择项本身就该显示各自的母语名（简体中文 / English）。
    const exempt = new Set<MessageKey>(['settings.language.zh'])
    const leaked = keys.filter((key) => !exempt.has(key) && /[一-鿿]/u.test(enUS[key]))
    expect(leaked).toEqual([])
  })

  it('两边都没有空值', () => {
    expect(keys.filter((key) => !zhCN[key].trim() || !enUS[key].trim())).toEqual([])
  })

  it('占位符两边一致', () => {
    // "共 {n} 条" 翻成英文时漏掉 {n}，界面上就会少一个数字且没人报错。
    const holders = (value: string) => [...value.matchAll(/\{(\w+)\}/gu)].map(([, name]) => name).sort()
    const mismatched = keys.filter((key) =>
      JSON.stringify(holders(zhCN[key])) !== JSON.stringify(holders(enUS[key])))
    expect(mismatched).toEqual([])
  })

  it('每个登录错误码都有对应文案', () => {
    // AUTH_MESSAGE_CODES 是共享清单（shared/ipc.ts）。新增一个码却忘了配 auth.<code> 文案，
    // 界面会静默回退成通用错误——这里当场挂掉，把它挡在上线前。
    const missing = AUTH_MESSAGE_CODES.filter((code) =>
      !Object.hasOwn(zhCN, `auth.${code}`) || !Object.hasOwn(enUS, `auth.${code}`))
    expect(missing).toEqual([])
  })
})

describe('translate', () => {
  it('按语言取对应文案', () => {
    expect(translate('zh-CN', 'nav.leadPool')).toBe('线索池')
    expect(translate('en-US', 'nav.leadPool')).toBe('Lead Pool')
  })

  it('替换占位符，缺的原样留着', () => {
    expect(formatMessage('共 {n} 条线索', { n: 28 })).toBe('共 28 条线索')
    // 漏传时留下 {n} 比显示 undefined 更容易被发现。
    expect(formatMessage('共 {n} 条线索')).toBe('共 {n} 条线索')
  })
})
