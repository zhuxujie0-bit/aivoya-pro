# Agent orchestration

`@aivoya/agent-orchestration` is the product-facing composition boundary for
portable Aivoya Skills. It executes a caller-supplied chain definition against
a caller-injected `PortableAgentModuleRegistry`; it imports no production Agent
implementation and contains no qualification, content, approval, or send
decision.

## Why order is data

A definition declares an ordered `steps` array. Every step names its Agent and
Skill and builds its input from JSON-safe literals or references to workflow
input, an earlier step record, or externally authenticated approval material.
Changing a chain therefore changes reviewed data, not orchestration code.
Forward references and Agent/Skill ownership mismatches fail closed.

```ts
const definition = {
  schemaVersion: 'agent-chain-definition/1',
  chainId: 'outreach-v1',
  version: '1.0.0',
  steps: [
    {
      stepId: 'review',
      agentId: 'shouheng',
      skillId: 'shouheng/open-review-gate',
      input: { draft: { $from: 'workflow', path: ['draft'] } },
      waitForApproval: 'outreach-review',
    },
    {
      stepId: 'schedule',
      agentId: 'feishu',
      skillId: 'feishu/schedule-approved-outreach',
      requiresApproval: 'outreach-review',
      input: {
        reviewToken: { $from: 'approval', approvalKey: 'outreach-review' },
      },
    },
  ],
} as const
```

Every `requiresApproval` must have an earlier matching `waitForApproval`, and a
run without that material returns `waiting_approval` before resolving or
invoking the protected step. `approvals` is a trusted internal input boundary:
the product caller must populate it only from the existing authenticated
守衡 review-decision service. The orchestrator neither mints nor approves a
decision. The protected Skill remains responsible for checking that its review
token is approved, unrevoked, unexpired, and bound to the exact immutable
content, audience, channel, and schedule.

## File record

The caller owns one `outputRoot` per stable `workflowRunId`. The runner writes:

- `run.json`: canonical process state with each resolved input fingerprint,
  module version, full Skill result, evidence projections, artifacts, domain
  mutations, terminal state, and expectation differences.
- `differences.json`: a smaller machine-readable list of exact JSON-pointer
  differences between declared expectations and actual results.

Both use stable key ordering and contain no generated timestamps. Step run IDs
and idempotency keys are derived deterministically from the workflow, chain,
and step identities. Re-entering the same output root reuses completed steps;
after approval it resumes at the first protected step rather than replaying the
review segment. Different workflow IDs are intentionally different runs.

Files were chosen instead of PostgreSQL because this layer must remain portable
and branch-independent, the existing portable runtime already establishes a
file/replay model, and adding canonical business persistence or a migration
would cross the production-activation boundary. A future store adapter can use
the same record without changing chain semantics.

## Terminal states

- `stopped`: a Skill correctly refused; its `result.data` is preserved verbatim
  as the readable reason.
- `failed`: a Skill returned `failed`, emitted invalid output, was missing, or
  threw; its error is structurally separate from refusal.
- `waiting_review`: a Skill returned `needs_review`.
- `waiting_approval`: a declared external approval gate has not been satisfied.
- `completed`: all declared steps completed.

The orchestrator never interprets those reasons as business facts and never
turns a refusal into an exception.
