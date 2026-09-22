import { describe, expect, it } from 'vitest'
import type { Request } from 'express'
import { resolveClientIp } from './client-ip.js'

function request(headers: Record<string, string>, ip?: string): Request {
  return {
    ip,
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request
}

/**
 * 这组用例守的是一个必现过的线上故障：人机验证凭据按 HMAC(email)+HMAC(ip) 绑定主体，
 * 而生产链路下 `request.ip` 拿到的是 Cloudflare 的**回源出口 IP**——同一个用户前后两次请求
 * 可能来自不同出口，于是用户在抓娃娃机里验证通过、换 proof 时却被判失效，
 * 界面提示「验证已失效，请重新登录」而他正在重新登录，永远登不进去。
 * 详见 client-ip.ts 的说明。
 */
describe('真实客户端 IP 解析', () => {
  it('有 CF-Connecting-IP 时用它，而不是被 nginx 覆盖过的 request.ip', () => {
    // request.ip 这里是 Cloudflare 的回源出口地址（nginx 写的 X-Forwarded-For $remote_addr），
    // 它在同一次登录流程的两次请求之间就会变——正是故障的根因。
    const resolved = resolveClientIp(request({ 'cf-connecting-ip': '203.0.113.9' }, '172.68.244.7'))
    expect(resolved).toBe('203.0.113.9')
  })

  it('同一客户端的连续请求即使回源出口不同，解析结果也稳定', () => {
    const first = resolveClientIp(request({ 'cf-connecting-ip': '203.0.113.9' }, '172.68.244.7'))
    const second = resolveClientIp(request({ 'cf-connecting-ip': '203.0.113.9' }, '104.23.160.31'))
    // 稳定性才是这次修复的全部意义：绑定两端必须算出同一个值。
    expect(second).toBe(first)
  })

  it('没有 CF-Connecting-IP 时回退到 request.ip（本地直连、内网调用）', () => {
    expect(resolveClientIp(request({}, '127.0.0.1'))).toBe('127.0.0.1')
  })

  it('CF-Connecting-IP 是空白时同样回退，不会把空串当成一个地址', () => {
    // 空串若被当作 IP 用掉，绑定就退化成"所有人共用同一个主体"。
    expect(resolveClientIp(request({ 'cf-connecting-ip': '   ' }, '127.0.0.1'))).toBe('127.0.0.1')
  })

  it('两端都没有时如实返回 undefined，由调用方决定怎么处理', () => {
    expect(resolveClientIp(request({}))).toBeUndefined()
  })
})
