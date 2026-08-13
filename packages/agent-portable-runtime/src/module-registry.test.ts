import { describe, expect, it } from 'vitest'

import {
  AGENT_IDS,
  AGENT_SKILL_IDS,
  type AgentId,
  type AgentSkillId,
} from '@aivoya/contracts'

import type { PortableAgentModule } from './contracts.js'
import { PortableAgentModuleRegistry } from './module-registry.js'

function harnessModule(
  agentId: AgentId = 'xiwei',
  skillIds?: readonly AgentSkillId[],
): PortableAgentModule {
  const ownedSkills = skillIds ?? AGENT_SKILL_IDS.filter((skillId) => skillId.startsWith(`${agentId}/`))
  return {
    agentId,
    moduleVersion: `${agentId}-runtime/1`,
    skillIds: ownedSkills,
    prepare: async () => {
      throw new Error('registry test module must not run')
    },
  }
}

describe('PortableAgentModuleRegistry', () => {
  it('resolves only explicitly injected test and harness modules', () => {
    const module = harnessModule('xiwei', ['xiwei/build-product-profile'])
    const registry = new PortableAgentModuleRegistry([module])

    expect(registry.resolve('xiwei', 'xiwei/build-product-profile')).toBe(module)
  })

  it('has an empty default surface for CLI and production boundaries', () => {
    expect(() => new PortableAgentModuleRegistry([])).toThrow(/explicit|empty/i)

    const empty = PortableAgentModuleRegistry.empty()
    expect(() => empty.resolve('xiwei', 'xiwei/build-product-profile')).toThrow(/module missing/i)
    expect(() => empty.resolve('guanlan', 'guanlan/research-target-market')).toThrow(/module missing/i)
  })

  it('accepts all eight frozen Agents only through the Foundation registry', () => {
    const modules = AGENT_IDS.map((agentId) => harnessModule(agentId))
    const registry = new PortableAgentModuleRegistry(modules)

    for (const agentId of AGENT_IDS) {
      for (const skillId of AGENT_SKILL_IDS.filter((skillId) => skillId.startsWith(`${agentId}/`))) {
        expect(registry.resolve(agentId, skillId).agentId).toBe(agentId)
      }
    }
  })

  it('rejects duplicate Agent module identity', () => {
    expect(() => new PortableAgentModuleRegistry([
      harnessModule('xiwei', ['xiwei/build-product-profile']),
      harnessModule('xiwei', ['xiwei/extract-product-evidence']),
    ])).toThrow(/duplicate|Agent|module/i)
  })

  it('rejects duplicate Skill ownership', () => {
    expect(() => new PortableAgentModuleRegistry([
      harnessModule('xiwei', ['xiwei/build-product-profile', 'xiwei/build-product-profile']),
    ])).toThrow(/duplicate|Skill/i)
  })

  it('rejects unknown Agent and Skill identities', () => {
    const unknownAgent = {
      ...harnessModule('xiwei'),
      agentId: 'nova',
    } as unknown as PortableAgentModule
    const unknownSkill = {
      ...harnessModule('xiwei'),
      skillIds: ['xiwei/not-a-skill'],
    } as unknown as PortableAgentModule

    expect(() => new PortableAgentModuleRegistry([unknownAgent])).toThrow(/unknown|Agent/i)
    expect(() => new PortableAgentModuleRegistry([unknownSkill])).toThrow(/unknown|Skill/i)
  })

  it('rejects Agent-to-Skill ownership errors', () => {
    expect(() => new PortableAgentModuleRegistry([
      harnessModule('guanlan', ['xiwei/build-product-profile']),
    ])).toThrow(/owner|belong|Skill/i)
  })

  it('reports a stable module-missing error for unregistered requests', () => {
    const registry = new PortableAgentModuleRegistry([
      harnessModule('xiwei', ['xiwei/build-product-profile']),
    ])

    expect(() => registry.resolve('xiwei', 'xiwei/extract-product-evidence'))
      .toThrow(/module missing/i)
    expect(() => registry.resolve('fupan', 'fupan/classify-outcome'))
      .toThrow(/module missing/i)
  })
})
