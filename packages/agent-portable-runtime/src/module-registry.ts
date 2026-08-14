import {
  AGENT_IDS,
  AGENT_SKILL_IDS,
  type AgentId,
  type AgentSkillId,
} from '@aivoya/contracts'

import type { PortableAgentModule } from './contracts.js'

export class PortableModuleRegistryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortableModuleRegistryError'
  }
}

export class PortableAgentModuleMissingError extends PortableModuleRegistryError {
  readonly code = 'module_missing'

  constructor(agentId: string, skillId: string) {
    super(`module missing for ${agentId}/${skillId}`)
    this.name = 'PortableAgentModuleMissingError'
  }
}

function isFrozenAgentId(value: string): value is AgentId {
  return (AGENT_IDS as readonly string[]).includes(value)
}

function isFrozenSkillId(value: string): value is AgentSkillId {
  return (AGENT_SKILL_IDS as readonly string[]).includes(value)
}

function skillBelongsToAgent(agentId: AgentId, skillId: AgentSkillId): boolean {
  return skillId.startsWith(`${agentId}/`)
}

export class PortableAgentModuleRegistry {
  private static readonly emptyRegistryToken = Symbol('PortableAgentModuleRegistry.empty')

  private readonly modulesByAgent = new Map<AgentId, PortableAgentModule>()
  private readonly skillIdsByAgent = new Map<AgentId, ReadonlySet<AgentSkillId>>()

  constructor(modules: readonly PortableAgentModule[], emptyRegistryToken?: symbol) {
    if (modules.length === 0 && emptyRegistryToken !== PortableAgentModuleRegistry.emptyRegistryToken) {
      throw new PortableModuleRegistryError('at least one explicit portable module is required')
    }

    for (const module of modules) {
      if (!isFrozenAgentId(module.agentId)) {
        throw new PortableModuleRegistryError('unknown portable Agent identity')
      }
      if (this.modulesByAgent.has(module.agentId)) {
        throw new PortableModuleRegistryError(`duplicate portable module identity: ${module.agentId}`)
      }
      if (typeof module.moduleVersion !== 'string' || module.moduleVersion.trim().length === 0) {
        throw new PortableModuleRegistryError(`portable module version is required: ${module.agentId}`)
      }
      if (module.skillIds.length === 0) {
        throw new PortableModuleRegistryError(`portable module declares no Skills: ${module.agentId}`)
      }

      const ownedSkills = new Set<AgentSkillId>()
      for (const skillId of module.skillIds) {
        if (!isFrozenSkillId(skillId)) {
          throw new PortableModuleRegistryError(`unknown portable Skill identity: ${String(skillId)}`)
        }
        if (!skillBelongsToAgent(module.agentId, skillId)) {
          throw new PortableModuleRegistryError(`Skill ${skillId} does not belong to Agent ${module.agentId}`)
        }
        if (ownedSkills.has(skillId)) {
          throw new PortableModuleRegistryError(`duplicate portable Skill ownership: ${skillId}`)
        }
        ownedSkills.add(skillId)
      }

      this.modulesByAgent.set(module.agentId, module)
      this.skillIdsByAgent.set(module.agentId, ownedSkills)
    }
  }

  static empty(): PortableAgentModuleRegistry {
    return new PortableAgentModuleRegistry([], PortableAgentModuleRegistry.emptyRegistryToken)
  }

  resolve(agentId: AgentId, skillId: AgentSkillId): PortableAgentModule {
    const module = this.modulesByAgent.get(agentId)
    const ownedSkills = this.skillIdsByAgent.get(agentId)
    if (!module || !ownedSkills?.has(skillId)) {
      throw new PortableAgentModuleMissingError(agentId, skillId)
    }
    return module
  }
}
