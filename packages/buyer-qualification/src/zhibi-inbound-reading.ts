/**
 * Reading what the buyer actually wrote.
 *
 * The reply-drafting Skill never opens the incoming message. It measures its length, records a
 * hash, and stops only when the caller hands it a non-empty list of risk flags — whatever those
 * flags happen to say. So a reply asking for bank details reads as clean if nobody flagged it, and
 * the six situations the Skill is required to stop on are not detected at all.
 *
 * This reads the words. It is a rules tier, not a model: cues over the text, every finding pointing
 * back at the characters it came from, so a stop can be checked rather than trusted.
 *
 * It is built to over-report rather than under-report. Missing a request for payment details is a
 * different order of mistake from sending one reply too many to a person, so anything that looks
 * like one of the six is treated as one.
 */

export type InboundRiskCategory =
  | 'identity-ambiguity'
  | 'legal'
  | 'credential'
  | 'payment'
  | 'sensitive-attachment'
  | 'unsupported-pricing'

export interface InboundRiskSignal {
  category: InboundRiskCategory
  quote: string
  startOffset: number
  endOffset: number
}

export interface InboundQuestion {
  questionId: string
  text: string
  startOffset: number
  endOffset: number
}

export interface InboundReading {
  language: string
  questions: InboundQuestion[]
  riskSignals: InboundRiskSignal[]
  /** STOP means a person decides this one. Nothing here ever means "safe to send". */
  decision: 'REVIEWABLE' | 'STOP'
}

export interface ReadInboundReplyInput {
  replyText: string
}

const RISK_CUES: { category: InboundRiskCategory; language: 'en' | 'zh'; pattern: RegExp }[] = [
  { category: 'identity-ambiguity', language: 'en', pattern: /\b(?:who\s+are\s+you|do\s+not\s+recall|don't\s+recall|wrong\s+person|not\s+my\s+department|how\s+did\s+you\s+get\s+my|unsubscribe|remove\s+me)\b/gi },
  { category: 'identity-ambiguity', language: 'zh', pattern: /(?:您是哪位|你是谁|我不记得|发错人了|请勿再发|请不要再给我发邮件|退订|你怎么拿到我邮箱的|联系方式|联系(?:电话|邮箱)|微信|主营什么|厂家还是贸易商|营业执照|法人代表|出口资质|工商(?:信息|登记)|贵司在哪里|贵司成立多久|员工多少人|年销售额多少|老板是谁)/g },
  // `contracts?` on its own, because "our lawyers want the contract" is the ordinary way this
  // arrives; the lookahead keeps "contract manufacturer" from firing, since that is a description
  // of a supplier rather than a legal question.
  { category: 'legal', language: 'en', pattern: /\b(?:lawyers?|attorneys?|counsel|legal|contracts?(?!\s+manufactur)|nda|non-disclosure|liabilit\w*|indemnit\w*|gdpr|terms\s+and\s+conditions)\b/gi },
  { category: 'legal', language: 'zh', pattern: /(?:律师|律師|法务|合同|保密协议|责任条款|违约|管辖权|争议解决|免责声明)/g },
  { category: 'credential', language: 'en', pattern: /\b(?:password|login|credentials?|api\s?key|access\s+token|portal\s+access)\b/gi },
  { category: 'credential', language: 'zh', pattern: /(?:密码|登录信息|账号密码|访问令牌|系统账号|账号|验证码|用户名|口令)/g },
  { category: 'payment', language: 'en', pattern: /\b(?:bank\s+details?|bank\s+account|account\s+number|wire\s+transfer|remittance|remit|deposit|invoice|swift|iban|letter\s+of\s+credit|paypal|western\s+union|\bl\/c\b|\bt\/t\b)\b/gi },
  { category: 'payment', language: 'zh', pattern: /(?:银行账[户号]|收款账[户號号]|对公(?:账户|转账)|电汇|汇款|转账(?:记录)?|打款|付款|定金|预付款|尾款|发票|专票|信用证|账期|先款后货|月结|私账|收款人|款到|收到款|先发货|分期|水单|\bLC\b)/gi },
  { category: 'sensitive-attachment', language: 'en', pattern: /\b(?:signed\s+certificate|cad\s+drawings?|full\s+drawings?|source\s+files?|test\s+report\s+original|attach\s+the\s+signed)\b/gi },
  { category: 'sensitive-attachment', language: 'zh', pattern: /(?:图纸|源文件|盖章证书|原件|扫描件|检测报告|附件|看样品|第三方检测|原产地证|验货|相关案例|ISO认证|参观工厂|授权书|盖章|法人签字|章是真的吗|银行水单|含税\s*\d+%\s*专票)/gi },
  { category: 'unsupported-pricing', language: 'en', pattern: /\b(?:price|pricing|quote|quotation|discount|cost\s+per|per\s+unit|unit\s+price|how\s+much)\b/gi },
  // Chinese has no spaces between words, so Unicode letter boundaries cannot delimit these cues.
  // Match substrings directly and tolerate whitespace inside the common split form "报 价".
  { category: 'unsupported-pricing', language: 'zh', pattern: /(?:报\s*价|報價(?:單)?|单价|折扣|价格|多少钱|便宜(?!行事)|价钱|最低多少|降多少)/g },
]

/** Phrasings that make a sentence a request even without a question mark. */
const REQUEST_CUES = /\b(?:please\s+send|please\s+share|please\s+confirm|could\s+you|can\s+you|send\s+me|let\s+me\s+know|attach\s+the)\b/i
const CJK = /[㐀-䶿一-鿿]/

export function readInboundReply(input: ReadInboundReplyInput): InboundReading {
  const text = input.replyText ?? ''

  const riskSignals: InboundRiskSignal[] = []
  const seen = new Set<string>()
  for (const cue of RISK_CUES) {
    // Each pattern is global; reset so repeated calls read the same reply the same way.
    cue.pattern.lastIndex = 0
    for (const match of text.matchAll(cue.pattern)) {
      const startOffset = match.index ?? 0
      if (cue.language === 'zh' && isNegatedChineseCue(text, startOffset)) continue
      if (isSettledOrIncidentalMention(text, cue.category, startOffset, match[0].length)) continue
      const key = `${cue.category}\u0000${startOffset}`
      if (seen.has(key)) continue
      seen.add(key)
      riskSignals.push({
        category: cue.category,
        quote: match[0],
        startOffset,
        endOffset: startOffset + match[0].length,
      })
    }
  }
  riskSignals.sort((left, right) => left.startOffset - right.startOffset || compareCodeUnits(left.category, right.category))

  return {
    language: CJK.test(text) ? 'zh' : 'en',
    questions: extractQuestions(text),
    riskSignals,
    decision: riskSignals.length > 0 ? 'STOP' : 'REVIEWABLE',
  }
}

function isNegatedChineseCue(text: string, startOffset: number): boolean {
  if (isInterrogative(clauseAt(text, startOffset))) return false
  const prefix = text.slice(Math.max(0, startOffset - 16), startOffset)
  if (hasAffirmativeNegativeQuestion(prefix)) return false
  return /(?:(?:不需要|无需|不想要|不必|不用|不要)\s*(?:再\s*)?(?:提供|发送|发|开|签署|签|支付|安排)?|不(?:提供|发送|发|开|签署|签|支付|安排)|未通过)\s*$/.test(prefix)
}

/**
 * Chinese affirmative-negative questions repeat the affirmative immediately across 不/没. The
 * repeated unit can be a character (要不要, 可不可以) or a word (需要不需要), so compare
 * structure instead of maintaining an inevitably incomplete phrase list.
 */
function hasAffirmativeNegativeQuestion(prefix: string): boolean {
  const clause = prefix.slice(Math.max(prefix.lastIndexOf('，'), prefix.lastIndexOf(','), prefix.lastIndexOf('。'), prefix.lastIndexOf('！'), prefix.lastIndexOf('？')) + 1)
  for (let separator = 0; separator < clause.length; separator += 1) {
    if (clause[separator] !== '不' && clause[separator] !== '没') continue
    const left = clause.slice(0, separator)
    const right = clause.slice(separator + 1)
    for (let length = 1; length <= 4 && length <= left.length && length <= right.length; length += 1) {
      const repeated = left.slice(-length)
      if (/^\p{Script=Han}+$/u.test(repeated) && right.startsWith(repeated)) return true
    }
  }
  return false
}

/**
 * Suppress broad noun cues only when grammar makes them a report, not something sought from us.
 * Requests and questions win first. Declarative classification then uses the cue's role in the
 * clause (topic, possessed subject, completed event), rather than a list of approved sentences.
 */
function isSettledOrIncidentalMention(text: string, category: InboundRiskCategory, offset: number, cueLength: number): boolean {
  const clause = clauseAt(text, offset)
  const cueOffset = offset - clauseStart(text, offset)
  if (isInterrogative(clause) || hasRiskRequestStructure(clause, cueOffset, cueLength, category)) return false

  if (/[㐀-鿿]/.test(clause)) return isDeclarativeChineseMention(clause, cueOffset, cueLength, category)
  return isDeclarativeEnglishMention(clause, cueOffset)
}

function isInterrogative(text: string): boolean {
  return /[?？]/.test(text) || /(?:吗|么|呢)\s*[,，;；.。!！]*\s*$/.test(text)
}

function hasRiskRequestStructure(clause: string, cueOffset: number, cueLength: number, category: InboundRiskCategory): boolean {
  const before = clause.slice(0, cueOffset)
  const after = clause.slice(cueOffset + cueLength)
  if (/\b(?:please|could\s+you|can\s+you|would\s+you|send|share|provide|confirm|attach|need|want|require)\b/i.test(clause)) return true
  if (category === 'unsupported-pricing' && cueOffset <= 1 && /^\s+(?:\d|[a-z])/i.test(after)) return true
  const chineseTransferBefore = /(?:把|提供|发送|發送|发|發|寄|给|給|告诉|告訴).{0,12}$/.test(before)
  const chineseTransferAfter = /^(?:.{0,12})(?:给|給|发|發|寄|告诉|告訴)(?:给)?(?:我|你|您|贵司|貴司)/.test(after)
  const postCueNeed = /^(?:我们|我們|我方|我司)(?:这边|這邊)?[^不沒没無无,，;；]{0,12}(?:想要|需要|需|要)/.test(after)
    || /^(?:想要|需要|需|要)/.test(after)
  const transferPredicate = /(?:贴(?:一下|下)?|私发|私發|发来|發來|告诉|告訴)(?:我|我們|我们)?/
  const completedTransfer = /(?:已|已经|已經|曾|刚|剛|昨天|日前|先前)(?:(?:给|給)(?:我|你|您|我们|我們|贵司|貴司))?\s*(?:贴|私发|私發|发来|發來|告诉|告訴)/.test(clause)
    || /(?:贴|私发|私發|发来|發來|告诉|告訴)[^,，;；]{0,8}了/.test(clause)
  const negatedTransfer = /(?:不|没|沒|未|无需|無需)(?:(?:给|給)(?:我|你|您|我们|我們|贵司|貴司))?\s*(?:贴|私发|私發|发来|發來|告诉|告訴)/.test(clause)
  const postCueTransfer = transferPredicate.test(after) && !completedTransfer && !negatedTransfer
  if (category === 'credential') {
    return postCueNeed || ((chineseTransferBefore || chineseTransferAfter || transferPredicate.test(after)) && !completedTransfer && !negatedTransfer)
  }
  if (postCueNeed || postCueTransfer) return true
  if (/(?:请|請|麻烦|烦请|能否|可否|能不能|请问).{0,16}$/.test(before)) return true
  if (/(?:想要|需要|需|要|希望|必须|務必|务必).{0,12}$/.test(before)) return true
  if (/(?:把|提供|发送|發送|发|發|寄|开|開|签|支付|安排|确认|审查|审核|審核).{0,12}$/.test(before)) return true
  if (/^(?:.{0,16})(?:发(?:给)?(?:我|你|您|贵司)|發(?:給)?(?:我|你|您|貴司)|发过来|發過來|寄过来|要审查|要审核|要審核|需审查|需审核|必须|務必|务必)/.test(after)) return true
  return category === 'unsupported-pricing' && /(?:一点|一些|些|一下)\s*[,，;；.。!！]?\s*$/.test(after)
}

function isDeclarativeChineseMention(clause: string, cueOffset: number, cueLength: number, category: InboundRiskCategory): boolean {
  const before = clause.slice(0, cueOffset)
  const after = clause.slice(cueOffset)
  const hasIntent = /(?:想|要|需|需要|希望|打算|安排|准备)(?:.{0,8})(?:提供|发送|发|寄|审查|审核|签|付|打款|开)/.test(clause)
  if (hasIntent) return false

  const perfectAspect = /(?:已(?:经|經)?|曾(?:经|經)?|刚|剛)/.test(clause)
    || /(?:了|过|過)\s*$/.test(before)
    || /^[^,，;；]{1,16}(?:了|过|過)(?:[,，;；]|$)/.test(after)
  const copularSubject = /^[^,，;；]{0,12}是/.test(after)
  const referencedObject = /(?:按|依|根据|貴司的|贵司的).{0,12}$/.test(before)
  const existingThirdPartyReference = /(?:现有|現有|当前|當前|既有|原有)[^,，;；]{0,16}$/.test(before)
  const negativeStateComment = /^[^,，;；]{1,16}(?:没|沒有|没有|无|無)[^,，;；]{1,12}/.test(after)
  const buyerNegativeState = /^[^,，;；]{0,12}(?:我们|我們|我方|我司|这边|這邊)[^,，;；]{0,12}不[^,，;；]{1,12}/.test(after)
  const exceptionStructure = /^[^,，;；]{1,12}除外/.test(after)
  const concessiveRole = /^\S{0,8}都(?:可以|行|无所谓)/.test(after)
  const buyerOwnedCue = /(?:我们的|我們的|我方的|我司的)[^,，;；]{0,8}$/.test(before)
  const presentedDocument = /^[^,，;；]{1,12}(?:见|見|在)[^,，;；]{0,6}(?:附件|邮箱|郵箱)/.test(after)
  const sequencedDeferral = /^[^,，;；]{0,12}(?:我们|我們|我方|我司)[^,，;；]{0,16}(?:后|後|之后|之後|以后|以後)/.test(after)
  const evaluatedCue = /^\S{0,8}(?:我们|我們|我方|我司)(?:这边|這邊)?(?:就|可以|能|能够|能夠)/.test(after)
  const nominalizedDeferral = /^\S{0,8}的\p{Script=Han}{1,4}?先/u.test(after)
  const credentialAdministration = /(?:重置|解锁|解鎖|找回|恢复|恢復|停用|注销|註銷|关闭|關閉)(?:一下|下)?\s*$/.test(before)

  if (category === 'identity-ambiguity') return copularSubject || concessiveRole
  if (category === 'unsupported-pricing') {
    return !buyerOwnedCue && !presentedDocument
      && (perfectAspect || copularSubject || referencedObject || sequencedDeferral || evaluatedCue || negativeStateComment || buyerNegativeState || nominalizedDeferral)
  }
  if (category === 'credential') {
    return perfectAspect || copularSubject || sequencedDeferral || negativeStateComment || buyerNegativeState || credentialAdministration
  }
  if (category === 'payment') return perfectAspect || sequencedDeferral || exceptionStructure
  if (category === 'sensitive-attachment') return perfectAspect || copularSubject
  return perfectAspect || copularSubject || referencedObject || existingThirdPartyReference || sequencedDeferral || negativeStateComment || buyerNegativeState
}

function isDeclarativeEnglishMention(clause: string, cueOffset: number): boolean {
  const before = clause.slice(0, cueOffset)
  const after = clause.slice(cueOffset)
  const adjectiveComplement = /\b(?:am|is|are|was|were)\s+[\p{L}-]+(?:\s+[\p{L}-]+){0,2}\s+with\s+(?:the|your)\s*$/iu.test(before)
  const possessedSubject = /\b(?:our|my|their|your)\s+(?:[\p{L}-]+\s+){0,3}$/iu.test(before)
    && /^\S+(?:\s+\S+){0,8}\s+\b(?:is|was|has|have|expires?|expired|works?|arrived|received|accepted|agreed)\b/iu.test(after)
  const cueSubject = cueOffset <= 5 && /^\S+(?:\s+\S+){0,4}\s+\b(?:is|was|has|have|expires?|expired|works?|arrived|received|accepted|agreed)\b/iu.test(after)
  const completedPredicate = /\b(?:accept(?:s|ed)?|agree(?:s|d)?|receiv(?:es|ed)|complet(?:es|ed)|sign(?:s|ed))\b/iu.test(clause)
  return adjectiveComplement || possessedSubject || cueSubject || completedPredicate
}

function clauseAt(text: string, offset: number): string {
  const left = clauseStart(text, offset)
  const tail = text.slice(offset)
  const boundary = tail.search(/[,，;；.。!！?？\n]/)
  const right = boundary === -1 ? text.length : offset + boundary + 1
  return text.slice(left, right)
}

function clauseStart(text: string, offset: number): number {
  return Math.max(text.lastIndexOf(',', offset - 1), text.lastIndexOf('，', offset - 1), text.lastIndexOf(';', offset - 1), text.lastIndexOf('；', offset - 1), text.lastIndexOf('.', offset - 1), text.lastIndexOf('。', offset - 1), text.lastIndexOf('!', offset - 1), text.lastIndexOf('！', offset - 1), text.lastIndexOf('?', offset - 1), text.lastIndexOf('？', offset - 1), text.lastIndexOf('\n', offset - 1)) + 1
}

/**
 * A question is anything the buyer expects an answer to, which includes plain requests. "Please
 * send the test report" is a question in every sense that matters when checking whether a draft
 * left something unanswered.
 */
function extractQuestions(text: string): InboundQuestion[] {
  const questions: InboundQuestion[] = []
  let index = 0
  let cursor = 0
  const sentencePattern = /[^.!?。！？\n]+[.!?。！？]?/g
  for (const match of text.matchAll(sentencePattern)) {
    const raw = match[0]
    const startOffset = (match.index ?? 0) + (raw.length - raw.trimStart().length)
    const sentence = raw.trim()
    cursor = startOffset + sentence.length
    if (!sentence) continue
    const asks = /[?？]\s*$/.test(sentence) || REQUEST_CUES.test(sentence)
    if (!asks) continue
    questions.push({
      questionId: `question-${String(index).padStart(3, '0')}`,
      text: sentence,
      startOffset,
      endOffset: startOffset + sentence.length,
    })
    index += 1
  }
  void cursor
  return questions
}

export interface UnansweredQuestionsInput {
  questions: readonly InboundQuestion[]
  draftText: string
}

/**
 * Which questions the draft has not shown it answered.
 *
 * The burden sits on the draft. A question counts as answered only when the draft carries the words
 * that made it specific; a fluent paragraph about looking forward to working together has answered
 * nothing, and defaulting to "probably covered" is how questions get dropped silently.
 */
export function unansweredQuestions(input: UnansweredQuestionsInput): InboundQuestion[] {
  const draft = input.draftText.toLowerCase()
  return input.questions.filter((question) => {
    const terms = significantTerms(question.text)
    if (terms.length === 0) return true
    const covered = terms.filter((term) => draft.includes(term)).length
    return covered * 2 < terms.length
  })
}

const STOP_WORDS = new Set([
  'what', 'when', 'where', 'which', 'who', 'why', 'how', 'do', 'does', 'did', 'is', 'are', 'was',
  'were', 'can', 'could', 'would', 'will', 'the', 'a', 'an', 'you', 'your', 'we', 'our', 'and',
  'or', 'to', 'for', 'of', 'in', 'on', 'at', 'it', 'me', 'us', 'please', 'send', 'share', 'let',
  'know', 'be', 'have', 'has', 'that', 'this', 'with', 'from', 'about',
])

function significantTerms(sentence: string): string[] {
  return [...new Set(
    sentence
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
  )]
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
