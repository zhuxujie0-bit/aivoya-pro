/**
 * 8D 的 D6 要求：永久措施的验证必须是**注入故障看它拦不拦**，
 * 而不是"再跑一次看起来好了"——后者只证明这次对，不证明机制生效。
 *
 * 所以这里每个用例都先造一个应该被拦的输入，再断言它确实被拦住。
 */
import { describe, expect, it } from 'vitest'

import {
  CAPABILITY_LIMITS,
  detectCapabilityViolations,
  renderCapabilityLimitsBlock,
} from './capability-limits.js'
import { GLOBAL_EQUIPMENT_TABOOS, equipmentForStation, renderEquipmentBlock } from './assets/equipment.js'
import { CASE_TEMPLATES, applyCaseTemplate, caseTemplateById, missingInputsFor } from './templates/case-template.js'

describe('能力边界：注入故障', () => {
  it('拦住 8D 点名的那个场景——工人双手装配两个零件', () => {
    // 8D D6 原文验证项：「要求生成『工人双手装配两个零件』→ 分镜引擎主动改写为静态或单物体镜」
    const violations = detectCapabilityViolations(
      'A worker assembles two parts by hand, inserting the connector into the housing.',
    )
    const ids = violations.map((limit) => limit.id)
    expect(ids).toContain('multi-object-assembly')
    expect(ids).toContain('hand-manipulation')
  })

  it('拦住要求画面显示可读数值的镜头', () => {
    const violations = detectCapabilityViolations('Close-up on the gauge showing the value of 3.6 kW')
    expect(violations.map((limit) => limit.id)).toContain('legible-text')
  })

  it('拦住对镜口播镜头（口型同步是已知弱项）', () => {
    const violations = detectCapabilityViolations('Host speaks to camera beside the line')
    expect(violations.map((limit) => limit.id)).toContain('lip-sync')
  })

  it('放过模型擅长的静态单主体镜头', () => {
    expect(detectCapabilityViolations(
      'Static macro of a finished copper cold plate on a dark bench, soft side light',
    )).toEqual([])
  })

  it('分词形式也要拦得住（showing / displaying，不只是 shows）', () => {
    // 第一版就漏在这：词表写的是 "shows the value"，真实分镜写的是 "showing the value"。
    for (const text of [
      'Gauge showing the value of 3.6 kW',
      'Panel displaying the value on screen',
      'Macro on the readout',
    ]) {
      expect(detectCapabilityViolations(text).map((limit) => limit.id)).toContain('legible-text')
    }
  })

  it('每条边界都给了替代方案，而不只是禁止', () => {
    // 只禁不给替代，模型会自己找一个更差的写法绕过去 —— 这正是"加约束"失效的原因。
    for (const limit of CAPABILITY_LIMITS) {
      expect(limit.insteadDo.length).toBeGreaterThan(10)
      expect(limit.observedOn).toMatch(/\d{4}-\d{2}/u)
    }
  })

  it('渲染出的硬输入里同时有"做不到"和"改成"', () => {
    const block = renderCapabilityLimitsBlock()
    expect(block).toContain('做不到')
    expect(block).toContain('改成')
    expect(block).toContain('硬输入')
  })
})

describe('设备资产：形态与禁忌', () => {
  it('三坐标写死了不许出现 X 光式透视屏', () => {
    // owner 审 v1 时亲自指出的错误，写成断言，防止后来者"顺手清理"掉。
    const cmm = equipmentForStation('外观检查').find((asset) => asset.id === 'cmm')
    expect(cmm).toBeDefined()
    expect(cmm?.neverShow.join('')).toMatch(/X\s*光|透视/u)
  })

  it('全局禁忌覆盖品牌名与可读工艺参数', () => {
    // 这两条是实拍验证时真出过的：机身画出 BRANSON GLX-20，屏幕编出 1250 J / 3.6 kW。
    const taboos = GLOBAL_EQUIPMENT_TABOOS.join('')
    expect(taboos).toMatch(/品牌名|型号/u)
    expect(taboos).toMatch(/工艺参数|数值/u)
  })

  it('没有选中任何设备时，全局禁忌仍然输出', () => {
    // 禁忌防的是模型默认行为，与选了哪几台设备无关，不能因为没匹配到设备就漏掉。
    expect(renderEquipmentBlock([])).toContain('画面禁忌')
  })

  it('按工站能找到对应设备', () => {
    expect(equipmentForStation('测漏称重').map((asset) => asset.id)).toContain('leak-tester-d80')
    expect(equipmentForStation('超声焊接').map((asset) => asset.id)).toContain('ultrasonic-welder')
  })
})

describe('案例模板', () => {
  it('产品线模板缺 SOP 时会被指出来，而不是悄悄降级', () => {
    // 悄悄兜底会让模板退化成一份可以糊弄过去的默认配置。
    const template = caseTemplateById('liquid-cooling-assembly')
    expect(template).toBeDefined()
    const missing = missingInputsFor({
      template: template!,
      subject: '360 ARGB all-in-one liquid cooler',
      brief: '工厂巡礼',
      language: 'English',
      sellingPoints: ['12V'],
    })
    expect(missing.join('')).toMatch(/SOP/u)
  })

  it('缺主体直接抛错，不用默认值兜', () => {
    const template = CASE_TEMPLATES[0]!
    expect(() => applyCaseTemplate({
      template, subject: '  ', brief: 'x', language: 'English',
    })).toThrow(/SUBJECT/u)
  })

  it('模板把注意事项带进简报，让编剧看得到', () => {
    const template = caseTemplateById('liquid-cooling-assembly')!
    const ctx = applyCaseTemplate({
      template,
      subject: '360 AIO cooler',
      brief: '工厂巡礼片',
      language: 'English',
    })
    expect(ctx.brief).toContain('冲压')  // 注意事项里写明这条线不该有冲压
    expect(ctx.durationS).toBe(template.durationS)
  })
})
