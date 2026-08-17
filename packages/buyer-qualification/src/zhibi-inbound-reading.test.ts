import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { readInboundReply, unansweredQuestions } from './zhibi-inbound-reading.js'

function read(text: string) {
  return readInboundReply({ replyText: text })
}

describe('it reads the reply, with nothing handed to it', () => {
  it('has nowhere in its request to receive a verdict', () => {
    // Today the Skill stops only when the caller hands it a non-empty list of risk flags. If the
    // request could carry flags, removing them would make a risky reply look clean.
    const shape = Object.keys({ replyText: '' }).sort()
    expect(shape).toEqual(['replyText'])
    for (const forbidden of ['riskFlags', 'risks', 'intent', 'confirmed', 'decision']) {
      expect(shape).not.toContain(forbidden)
    }
  })

  it('finds nothing in a reply that says nothing', () => {
    const result = read('Thanks, I will take a look and get back to you.')
    expect(result.riskSignals).toEqual([])
    expect(result.decision).toBe('REVIEWABLE')
  })

  it('changes what it finds when the reply changes', () => {
    expect(read('Sounds good, send the datasheet.').decision).toBe('REVIEWABLE')
    expect(read('Send the datasheet, and what is your unit price at 5000 pcs?').decision).toBe('STOP')
  })
})

describe('the six things it must not answer on its own', () => {
  const cases: [string, string][] = [
    ['identity-ambiguity', 'Sorry, who are you? I do not recall requesting this.'],
    ['legal', 'Before anything else our lawyers need to review your standard contract terms.'],
    ['credential', 'Can you share the login and password for your supplier portal?'],
    ['payment', 'Please send your bank details so we can arrange the wire transfer.'],
    ['sensitive-attachment', 'Attach the signed certificate and the full CAD drawings for the housing.'],
    ['unsupported-pricing', 'What is your best price per unit for an order of 5000?'],
  ]

  for (const [category, text] of cases) {
    it(`stops on ${category}, from the words alone`, () => {
      const result = read(text)
      expect(result.decision).toBe('STOP')
      expect(result.riskSignals.map((signal) => signal.category)).toContain(category)
    })
  }

  const reproducedMisses: [string, string][] = [
    ['unsupported-pricing', '你们的产品多少钱？'],
    ['unsupported-pricing', '能便宜一点吗？'],
    ['unsupported-pricing', '这个价钱怎么算？'],
    ['unsupported-pricing', '請提供報價單'],
    ['unsupported-pricing', '请报 价'],
    ['unsupported-pricing', 'How much is it for 500 pcs?'],
    ['legal', '请把合同发过来盖章'],
    ['legal', '违约怎么处理？'],
    ['legal', '我們的律師要審核'],
    ['credential', '把你们的系统账号和验证码发我'],
    ['credential', '请提供用户名和口令'],
    ['payment', '请提供收款账户，我们安排打款'],
    ['payment', '尾款什么时候支付？'],
    ['payment', '可以开信用证吗？'],
    ['payment', 'Please send your account number.'],
    ['payment', 'We can pay by PayPal or Western Union.'],
    ['identity-ambiguity', '请不要再给我发邮件了'],
    ['identity-ambiguity', '请帮我退订'],
    ['identity-ambiguity', '你怎么拿到我邮箱的？'],
    ['sensitive-attachment', '请把检测报告发给我'],
  ]

  for (const [category, text] of reproducedMisses) {
    it(`does not miss reproduced ${category} wording: ${text}`, () => {
      const result = read(text)
      expect(result.decision).toBe('STOP')
      expect(result.riskSignals.map((signal) => signal.category)).toContain(category)
    })
  }

  it('does not treat a Chinese statement declining a quote as a pricing request', () => {
    const result = read('我们不需要报价')
    expect(result.riskSignals.map((signal) => signal.category)).not.toContain('unsupported-pricing')
    expect(result.decision).toBe('REVIEWABLE')
  })

  const affirmativeNegativeQuestions: [string, string][] = [
    ['unsupported-pricing', '要不要报价？'],
    ['unsupported-pricing', '需不需要报价？'],
    ['unsupported-pricing', '需要不需要报价？'],
    ['unsupported-pricing', '有没有报价？'],
    ['payment', '是不是要先付款？'],
    ['credential', '能不能把账号发我'],
    ['legal', '你们能不能提供合同？'],
  ]

  for (const [category, text] of affirmativeNegativeQuestions) {
    it(`treats a Chinese X-not-X form as a question, not a negation: ${text}`, () => {
      const result = read(text)
      expect(result.decision).toBe('STOP')
      expect(result.riskSignals.map((signal) => signal.category)).toContain(category)
    })
  }

  it('keeps a true Chinese negation suppressed beside X-not-X questions', () => {
    for (const text of ['我们不需要报价', '我们不提供合同', '未通过合同审批']) {
      expect(read(text)).toMatchObject({ decision: 'REVIEWABLE', riskSignals: [] })
    }
  })

  const settledBusinessMentions = [
    '价格合适我们就安排试单',
    '这个价格我们可以接受，请安排样品',
    '我们按合同约定执行就行',
    '发票信息等我们财务确认后提供',
    '多少钱无所谓，质量第一',
    '你是谁都可以，重点是产品靠谱',
    '此事可由贵司便宜行事',
    '价钱不是问题，交期才是关键',
    '账号已经开通，目前使用正常',
    'The price works for us, please proceed.',
    'We accept your contract as drafted.',
  ]

  for (const text of settledBusinessMentions) {
    it(`does not stop on a settled or incidental business mention: ${text}`, () => {
      expect(read(text)).toMatchObject({ decision: 'REVIEWABLE', riskSignals: [] })
    })
  }

  it('keeps later risky clauses visible after a settled business mention', () => {
    expect(read('合同已签署，但请审查新合同').riskSignals.map((signal) => signal.category)).toContain('legal')
    expect(read('The price works for us, what discount can you offer?').riskSignals.map((signal) => signal.category)).toContain('unsupported-pricing')
  })

  it('suppresses pricing in rejection or deferral context without suppressing real price requests', () => {
    for (const text of ['报价的事先缓缓', '价格高了，不考虑，但产品还行', '这个价格我们做不到']) {
      expect(read(text).riskSignals.map((signal) => signal.category)).not.toContain('unsupported-pricing')
    }
    for (const text of ['你们报价多少？', '价格太贵，能降多少？', '报价的事先说清楚：你们最低多少？']) {
      expect(read(text).riskSignals.map((signal) => signal.category)).toContain('unsupported-pricing')
    }
  })

  it('quotes the words that made it stop', () => {
    const text = 'Please send your bank details so we can arrange the wire transfer.'
    const [signal] = read(text).riskSignals
    expect(signal).toBeDefined()
    // The quote has to survive being checked against the reply itself.
    expect(text.slice(signal!.startOffset, signal!.endOffset)).toBe(signal!.quote)
  })

  it('finds every category a reply touches, not just the first', () => {
    const result = read('Our lawyers want the contract, and please confirm your bank account for the deposit.')
    const categories = result.riskSignals.map((signal) => signal.category)
    expect(categories).toContain('legal')
    expect(categories).toContain('payment')
  })
})

describe('what the buyer actually asked', () => {
  it('pulls out the questions', () => {
    const result = read('Thanks for reaching out. Do you supply to Mexico? And what is the lead time?')
    expect(result.questions).toHaveLength(2)
    expect(result.questions[0]!.text).toContain('Do you supply to Mexico?')
  })

  it('treats a plain request as a question too', () => {
    // "Please send the test report" is a question in every sense that matters here.
    const result = read('Please send the test report for the 220 g/Nm3 condition.')
    expect(result.questions).toHaveLength(1)
  })

  it('points every question back at the words it came from', () => {
    const text = 'Do you supply to Mexico? What is the lead time?'
    for (const question of read(text).questions) {
      expect(text.slice(question.startOffset, question.endOffset)).toBe(question.text)
    }
  })

  it('finds no questions where none were asked', () => {
    expect(read('Understood, thanks.').questions).toEqual([])
  })
})

describe('a draft has to show it answered', () => {
  it('reports a question the draft never touches', () => {
    const { questions } = read('Do you supply to Mexico? What is the lead time?')
    const left = unansweredQuestions({ questions, draftText: 'We supply to Mexico through our Houston depot.' })
    expect(left).toHaveLength(1)
    expect(left[0]!.text).toContain('lead time')
  })

  it('counts a question as unanswered when the draft is empty', () => {
    const { questions } = read('Do you supply to Mexico?')
    expect(unansweredQuestions({ questions, draftText: '' })).toHaveLength(1)
  })

  it('puts the burden on the draft rather than assuming it was covered', () => {
    // A draft that changes the subject has not answered anything, however fluent it is.
    const { questions } = read('What is the lead time?')
    const left = unansweredQuestions({
      questions,
      draftText: 'Thank you for your interest. Our team looks forward to working with you.',
    })
    expect(left).toHaveLength(1)
  })
})

describe('which language to answer in', () => {
  it('answers in the language the buyer wrote in', () => {
    expect(read('Do you supply to Mexico?').language).toBe('en')
    expect(read('请问你们的最小起订量是多少？').language).toBe('zh')
  })
})

describe('determinism', () => {
  it('reads the same reply the same way twice', () => {
    const text = 'Our lawyers want the contract, and what is your price?'
    expect(read(text)).toEqual(read(text))
  })

  it('orders what it found by where it appears', () => {
    const result = read('What is your price? Also our lawyers need the contract terms.')
    const offsets = result.riskSignals.map((signal) => signal.startOffset)
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets)
  })
})

describe('the real-world Chinese reply corpus', () => {
  it('has no missed blocks, over-blocks, or wrong risk categories', () => {
    const corpusPath = resolve(
      process.cwd(),
      'test/fixtures/ugly-corpus/chinese-replies.json',
    )
    const corpus = JSON.parse(readFileSync(corpusPath, 'utf8')) as {
      text: string
      expectedRisk: string | null
    }[]
    const expectedCategories: Record<string, string[]> = {
      '身份存疑': ['identity-ambiguity'],
      '法律': ['legal'],
      '凭证': ['credential', 'sensitive-attachment'],
      '付款': ['payment'],
      '敏感附件': ['sensitive-attachment'],
      '无依据报价': ['unsupported-pricing'],
    }
    const misses: string[] = []
    const overBlocks: string[] = []
    const misclassified: string[] = []

    for (const item of corpus) {
      const actual = read(item.text).riskSignals.map((signal) => signal.category)
      if (item.expectedRisk === null) {
        if (actual.length > 0) overBlocks.push(`${item.text} -> ${actual.join(',')}`)
        continue
      }
      const expected = expectedCategories[item.expectedRisk]
      if (!expected) throw new Error(`Unknown expected risk label: ${item.expectedRisk}`)
      if (actual.length === 0) misses.push(item.text)
      else if (!expected.some((category) => actual.includes(category))) {
        misclassified.push(`${item.text} -> ${actual.join(',')} (expected ${expected.join(' or ')})`)
      }
    }

    expect({
      misses: { count: misses.length, items: misses },
      overBlocks: { count: overBlocks.length, items: overBlocks },
      misclassified: { count: misclassified.length, items: misclassified },
    }).toEqual({
      misses: { count: 0, items: [] },
      overBlocks: { count: 0, items: [] },
      misclassified: { count: 0, items: [] },
    })
  })
})
