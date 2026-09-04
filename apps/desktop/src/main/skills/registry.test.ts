import { describe, expect, it } from 'vitest'
import { SearchSurfaceSchema } from '@aivoya/contracts'
import { SkillDescriptorSchema } from '../../shared/skills.js'
import { createSkillRegistry } from './registry.js'

describe('skill registry', () => {
  const registry = createSkillRegistry()

  it('describes every search surface exactly once', () => {
    // 注册表是界面取平台清单的唯一来源。漏一个平台，它就从界面上消失了，
    // 而采集仍然会跑——这种不一致必须在这里被挡住。
    const ids = registry.list().map(({ id }) => id).sort()
    expect(ids).toEqual([...SearchSurfaceSchema.options].sort())
  })

  it('keeps every descriptor valid and addressable by id', () => {
    for (const skill of registry.list()) {
      expect(() => SkillDescriptorSchema.parse(skill)).not.toThrow()
      expect(registry.get(skill.id)).toEqual(skill)
    }
    expect(registry.get('skill:not-installed')).toBeUndefined()
  })

  it('carries the capabilities that used to be hardcoded special cases', () => {
    // bing_visual_search 是纯上传通道（local-planner 的 IMAGE_UPLOAD_SURFACES）。
    expect(registry.get('bing_visual_search')?.capabilities.needsImage).toBe(true)
    // google_lens 同时支持关键词 Google Images，不强制要图；但靠图命中，保持单任务。
    expect(registry.get('google_lens')?.capabilities.needsImage).toBe(false)
    expect(registry.get('google_lens')?.capabilities.singleQueryOnly).toBe(true)
    // 网格化搜索目前只有 google_maps 支持（surface-runner 的 mapGridCellPlans 分支）。
    expect(registry.get('google_maps')?.capabilities.supportsGrid).toBe(true)
    expect(registry.get('bing_maps')?.capabilities.supportsGrid).toBe(false)
    // 两个地图技能都要先选中心点。
    for (const id of ['google_maps', 'bing_maps']) {
      expect(registry.get(id)?.capabilities.needsMapCenter).toBe(true)
    }
  })

  it('gives long and short labels for every skill', () => {
    // 长短两套文案此前是分开硬编码的：PlanEditor 用「Google 地图」，线索池表格用「地图」。
    for (const skill of registry.list()) {
      expect(skill.label.length).toBeGreaterThan(0)
      expect(skill.shortLabel.length).toBeGreaterThan(0)
    }
  })
})
