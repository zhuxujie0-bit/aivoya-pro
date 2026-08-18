#!/usr/bin/env node
// Drives the real Feishu send-lifecycle reducer to CALL_STARTED and hands the result to
// the SMTP outbound port, which opens a real SMTP socket to whatever SMTP_HOST says.
// The port refuses any host that is not this machine, so with the shipped defaults the
// only thing that can receive this is the local Mailpit container.
//
//   npm run outreach:send-mailpit
//
// Overridable: MAIL_FROM, MAIL_TO, MAIL_SUBJECT, MAIL_TEXT, SMTP_HOST, SMTP_PORT,
// SMTP_SECURE, OUTREACH_TENANT_ID.

import { createHash, randomUUID } from 'node:crypto'

import { loadSmtpSettings } from '@aivoya/config'
import {
  computeSmtpAudienceFingerprint,
  computeSmtpContentFingerprint,
  deliverApprovedSend,
  reduceFeishuSendLifecycle,
} from '@aivoya/outreach-execution-core'

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex')

const runId = randomUUID()
const tenantId = process.env.OUTREACH_TENANT_ID ?? '11111111-1111-4111-8111-111111111111'

const now = Date.now()
const asOf = new Date(now).toISOString()
const capturedAt = new Date(now - 60_000).toISOString()
const expiresAt = new Date(now + 3_600_000).toISOString()

const message = {
  from: process.env.MAIL_FROM ?? 'chijie@aivoya.local',
  to: process.env.MAIL_TO ?? 'buyer@aivoya.local',
  subject: process.env.MAIL_SUBJECT ?? `Aivoya outbound port check ${runId}`,
  text: process.env.MAIL_TEXT ?? [
    'This message was not written by the mail script.',
    '',
    'The lifecycle reducer took a fingerprint over this exact body before the send was',
    'approved. The SMTP port recomputed it and refused to open a socket until the two',
    'matched.',
    '',
    `run: ${runId}`,
  ].join('\n'),
}

const evidenceRef = {
  id: 'approval-evidence-1',
  tenantId,
  referenceKind: 'human_review',
  sourceType: 'human',
  sourceId: `approval-console:${runId}`,
  claim: 'A human approved this outbound message before the send lifecycle was proposed.',
  capturedAt,
  expiresAt,
  confidence: 1,
}

const request = {
  idempotencyKeyHash: sha256(`idempotency:${runId}`),
  requestFingerprint: sha256(`request:${runId}`),
  approvalBindingFingerprint: sha256(`approval-binding:${runId}`),
  approvalState: 'CURRENT_CLEAR',
  contentFingerprint: computeSmtpContentFingerprint(message),
  audienceFingerprint: computeSmtpAudienceFingerprint(message),
  channel: 'email',
  scheduleFingerprint: sha256(`schedule:${runId}`),
  attachmentSetFingerprint: sha256('attachment-set:empty'),
  accountScopeId: 'account-mailpit-local',
  recipientScopeId: 'recipient-mailpit-local',
  sequenceScopeId: 'sequence-mailpit-local',
  evidenceIds: [evidenceRef.id],
}

const leaseFingerprint = sha256(`lease:${runId}`)

function command(operation, previous, extra = {}) {
  return {
    tenantId,
    asOf,
    operation,
    request,
    evidenceRefs: [evidenceRef],
    ...(previous ? { previous } : {}),
    ...extra,
  }
}

function step(label, result) {
  if (result.status !== 'completed' || !result.proposal || !('snapshot' in result.proposal)) {
    console.error(`[chijie] ${label} did not complete:`, JSON.stringify(result, null, 2))
    process.exit(1)
  }
  const { snapshot } = result.proposal
  console.log(`[chijie] ${label}: ${result.reasonCode} -> state=${snapshot.state} attempt=${snapshot.attemptCount}`)
  return { result, snapshot }
}

const settings = loadSmtpSettings(process.env)
console.log(`[chijie] SMTP target: ${settings.host}:${settings.port} secure=${settings.secure}`)

const proposed = step('PROPOSE_JOB', reduceFeishuSendLifecycle(command('PROPOSE_JOB')))
const claimed = step('CLAIM_ATTEMPT', reduceFeishuSendLifecycle(
  command('CLAIM_ATTEMPT', proposed.snapshot, { leaseFingerprint, eventAt: asOf }),
))
const started = step('MARK_CALL_STARTED', reduceFeishuSendLifecycle(
  command('MARK_CALL_STARTED', claimed.snapshot, {
    attemptId: claimed.snapshot.lastAttempt.attemptId,
    leaseFingerprint,
    eventAt: asOf,
  }),
))

const delivery = await deliverApprovedSend({ result: started.result, message, settings })
console.log('[chijie] delivery:', JSON.stringify(delivery, null, 2))

if (delivery.status !== 'delivered') {
  console.error(`[chijie] nothing was sent (${delivery.status}/${delivery.reasonCode}).`)
  process.exit(1)
}

const accepted = step('RECORD_ACCEPTED', reduceFeishuSendLifecycle(
  command('RECORD_ACCEPTED', started.snapshot, {
    attemptId: started.snapshot.lastAttempt.attemptId,
    leaseFingerprint,
    acceptanceFingerprint: delivery.acceptanceFingerprint,
    eventAt: asOf,
  }),
))

console.log('')
console.log('[chijie] sent over SMTP and recorded by the kernel')
console.log(`  to:                ${message.to}`)
console.log(`  subject:           ${message.subject}`)
console.log(`  providerMessageId: ${delivery.providerMessageId}`)
console.log(`  lifecycleId:       ${accepted.snapshot.lifecycleId}`)
console.log(`  lifecycle state:   ${accepted.snapshot.state}`)
console.log('')
console.log('  read it back with:')
console.log('    curl -fsS http://127.0.0.1:8025/api/v1/messages')
