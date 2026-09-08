import { describe, expect, it } from 'vitest'

import { createInvite, getMemberErrorCopy, listMembers, resetMemberPassword, revokeInvite } from './members-client'

const inviteInput = { email: 'buyer@example.com', displayName: '张三', functions: ['leads'] as const, isAdmin: false }
const fetchResponse = (body: unknown, status = 400): typeof fetch => async () =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('member client local error provenance', () => {
  it('tags the exact known-code mapping while leaving its public error unchanged', async () => {
    const result = await listMembers(fetchResponse({ code: 'FORBIDDEN', message: 'Server message' }, 403))
    expect(result).toEqual({ ok: false, error: { code: 'FORBIDDEN', message: '你没有管理团队成员的权限。' } })
    if (!result.ok) expect(getMemberErrorCopy(result.error)).toEqual({ key: 'settings.team.error.forbidden' })
  })

  it('preserves the tag when invitation helpers throw, without tagging identical source messages', async () => {
    const local = await createInvite({ ...inviteInput, functions: [...inviteInput.functions] }, fetchResponse({ code: 'INVITE_ALREADY_ACCEPTED' })).catch((error: Error) => error)
    const source = await createInvite({ ...inviteInput, functions: [...inviteInput.functions] }, fetchResponse({ code: 'CUSTOM_ERROR', message: '该邀请已被接受。' })).catch((error: Error) => error)
    expect(local).toBeInstanceOf(Error)
    expect(source).toBeInstanceOf(Error)
    expect((local as Error).message).toBe('该邀请已被接受。')
    expect((source as Error).message).toBe('该邀请已被接受。')
    expect(getMemberErrorCopy(local)).toEqual({ key: 'settings.team.error.inviteAlreadyAccepted' })
    expect(getMemberErrorCopy(source)).toBeUndefined()
  })

  it('tags network, missing-error and malformed-success fallbacks at their producer', async () => {
    const network = await listMembers(async () => { throw new Error('offline') })
    const malformed = await listMembers(fetchResponse({ members: 'bad' }, 200))
    const missing = await listMembers(fetchResponse({}, 503))
    if (!network.ok) expect(getMemberErrorCopy(network.error)).toEqual({ key: 'settings.team.error.connection' })
    if (!malformed.ok) expect(getMemberErrorCopy(malformed.error)).toEqual({ key: 'settings.team.error.malformed' })
    if (!missing.ok) expect(getMemberErrorCopy(missing.error)).toEqual({ key: 'settings.team.error.requestFailed', vars: { status: 503 } })
    expect([network.ok, malformed.ok, missing.ok]).toEqual([false, false, false])
  })

  it('retains local provenance for reset and revoke errors', async () => {
    const reset = await resetMemberPassword('member-id', fetchResponse({ code: 'MEMBER_NOT_FOUND' }, 404)).catch((error: Error) => error)
    const revoke = await revokeInvite('invite-id', fetchResponse({ code: 'INVITE_NOT_FOUND' }, 404)).catch((error: Error) => error)
    expect(getMemberErrorCopy(reset)).toEqual({ key: 'settings.team.error.memberNotFound' })
    expect(getMemberErrorCopy(revoke as object)).toEqual({ key: 'settings.team.error.inviteNotFound' })
  })

  it('never treats inherited property names as local error codes', async () => {
    const result = await listMembers(fetchResponse({ code: 'constructor', message: '保留原始消息' }))
    expect(result).toEqual({ ok: false, error: { code: 'constructor', message: '保留原始消息' } })
    if (!result.ok) expect(getMemberErrorCopy(result.error)).toBeUndefined()
  })
})
