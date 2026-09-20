import assert from 'node:assert/strict'
import test from 'node:test'

import { memoryBoundaryViolations } from './verify-memory-boundary.mjs'

test('rejects direct Hindsight and memory-ledger access from Agent code', () => {
  const violations = memoryBoundaryViolations([
    {
      path: 'apps/api/src/agents/unsafe-agent.ts',
      content: "import { HindsightMemoryEngine } from '@aivoya/memory'\nconst row = db.agentMemoryRecord.findMany()\n",
    },
    {
      path: 'apps/worker/src/agents/also-unsafe.ts',
      content: "import { AgentMemoryStore } from '@aivoya/database'\n",
    },
  ])

  assert.deepEqual(violations.map(({ code }) => code), [
    'DIRECT_HINDSIGHT_ACCESS',
    'DIRECT_MEMORY_DATABASE_ACCESS',
    'DIRECT_MEMORY_DATABASE_ACCESS',
  ])
})

test('accepts MemoryGateway consumers and the explicit infrastructure adapters', () => {
  assert.deepEqual(memoryBoundaryViolations([
    {
      path: 'apps/api/src/agents/safe-agent.ts',
      content: "import type { MemoryGateway } from '@aivoya/memory'\n",
    },
    {
      path: 'packages/memory/src/hindsight-engine.ts',
      content: "return fetch('/v1/default/banks/id/memories/recall')\n",
    },
    {
      path: 'packages/memory/src/repository.ts',
      content: "import { AgentMemoryStore } from '@aivoya/database'\n",
    },
    {
      path: 'apps/worker/src/main.ts',
      content: "import { HindsightMemoryEngine } from '@aivoya/memory'\nimport { AgentMemoryOwnerCatalog } from '@aivoya/database'\n",
    },
    {
      path: 'apps/worker/src/bootstrap/memory.ts',
      content: "import { HindsightMemoryEngine } from '@aivoya/memory'\n",
    },
  ]), [])
})
