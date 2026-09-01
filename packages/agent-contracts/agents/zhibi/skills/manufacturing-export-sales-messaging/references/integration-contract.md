# Zhibi integration contract

## Selection predicate

Zhibi selects this Skill when:

```text
seller_sector in {manufacturing, manufacturing_export, oem_odm, industrial_supply, export_distribution}
AND requested_output = sales_message
AND intent in {cold, followup, reply, discovery, objection, proposal, negotiation}
AND (identified_company OR persisted_conversation)
AND evidence_refs is not empty
```

Otherwise use the generic sibling Skill or return `needs_review` for missing routing facts.

## Upstream nodes

| Trigger | Required bindings | Typical upstream edge |
|---|---|---|
| `value_hypothesis` | qualification/profile versions, company/contact, value hypothesis, evidence closure | `zhiyin/form-value-hypothesis` |
| `interaction_event` | persisted conversation/message, sender identity, prior draft/version, outcome intent/language | `fupan/classify-outcome` or inbox read |
| `human_request` | authenticated actor, target company/contact or conversation, objective, evidence refs | explicit Zhibi invocation |

The strict input is `input.schema.json`. It pins `agent_id=zhibi`, profile fingerprint and `as_of`, requires tenant-owned evidence, and uses a discriminated trigger binding: value-hypothesis artifact/version/fingerprint, interaction event/conversation/message version, or authenticated human request/actor. It rejects provider credentials, transport payloads, recipient-address operations, campaign commands, schedules, and send-job identities by `additionalProperties=false`.

## Local operator interface

```bash
python3 scripts/messaging_workflow.py plan --case <input.json>
python3 scripts/messaging_workflow.py check-input --case <input.json>
python3 scripts/messaging_workflow.py prepare-draft --case <input.json>
python3 scripts/messaging_workflow.py check-message --case <input.json> --message <draft.json>
python3 scripts/messaging_workflow.py selfcheck
```

Every operator returns `DONE`, `CONTINUE`, or `BLOCKED` with one `next_action`. File-read uncertainty is `BLOCKED` with non-zero exit.

## Output node

The strict result is `output.schema.json`, artifact type `manufacturing_export_sales_message_draft`. `completed` and `needs_review` results pin the canonical Skill ID and sole handoff, and include tenant, immutable identity, trigger/profile/input/content fingerprints, strategy, message, assertion-to-evidence/term/unknown mappings, structured asks and answer spans, adaptations, recomputable quality metrics, claim refs, follow-up delta lineage, risks, evidence refs, and telemetry. The main validator pairs a controlled result to its canonical input and rechecks approvals, protected tokens, questions, adaptations, quality, and lineage. Stopped/failed results require empty handoffs and strict reason data.

The only declared downstream edge is `shouheng/validate-claims`. `next_handoffs` is recorded intent, never execution. The Skill has no permission or interface for provider, scheduling, campaign, delivery, or external communication.
