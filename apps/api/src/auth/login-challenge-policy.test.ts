import { describe, expect, it } from 'vitest'

import { challengeRequiredForDevicePosture } from './login-challenge-policy.js'

describe('challengeRequiredForDevicePosture', () => {
  it('lets a private device in on the password alone', () => {
    // 此前是「勾选且尚未成为可信设备就必须验证」，等于每换一个浏览器、每清一次 cookie
    // 都要重玩一次抓娃娃机。可信设备凭据本来就只在登录成功后签发，所以那条规则要求用户
    // 先证明自己是人，才允许他用密码证明自己是谁——顺序反了。
    expect(challengeRequiredForDevicePosture(true)).toBe(false)
  })

  it('challenges every login on a device the user declined to trust', () => {
    // 不勾「仅限私人设备」按公共或临时设备处理。
    expect(challengeRequiredForDevicePosture(false)).toBe(true)
  })
})
